import { Plugin, TAbstractFile, TFile } from "obsidian";
import { AIClient, AIRequestError, buildChatEndpoint } from "./ai-client";
import { analyzeNote, type ProgressStage } from "./analyzer";
import { isPathExcluded } from "./context";
import { EmbeddingClient, isEmbeddingsEnabled } from "./embeddings";
import { embeddingText, entryToContext, IndexStore, isIndexFile, type IndexEntry } from "./index-store";
import { rankIndexedEntries } from "./ranking";
import { DEFAULT_SETTINGS, type AIPluginSettings } from "./settings";
import { AINoteInsightsSettingTab } from "./settings-tab";
import type { AnalysisResult } from "./types";
import { AI_INSIGHTS_VIEW_TYPE, AIInsightsView } from "./view";

interface CacheEntry {
	key: string;
	result: AnalysisResult;
	candidateMtimes: Record<string, number>;
}

const INDEX_DEBOUNCE_MS = 1500;
const EMBEDDING_BATCH_SIZE = 8;

export default class AINoteInsightsPlugin extends Plugin {
	settings: AIPluginSettings = { ...DEFAULT_SETTINGS };
	private cache = new Map<string, CacheEntry>();
	private indexStore!: IndexStore;
	private indexTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private embeddingAbort = new AbortController();
	private embeddingBusy = false;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.indexStore = new IndexStore(
			this.app.vault,
			this.app.metadataCache,
			() => this.settings,
			this.app.vault.configDir
		);

		this.registerView(
			AI_INSIGHTS_VIEW_TYPE,
			(leaf) => new AIInsightsView(leaf, this)
		);
		this.registerHoverLinkSource(AI_INSIGHTS_VIEW_TYPE, {
			display: "AI 笔记洞察",
			defaultMod: false,
		});

		this.addRibbonIcon("sparkles", "AI 笔记洞察", () => {
			void this.activateView();
		});
		this.addCommand({
			id: "show-ai-insights",
			name: "显示 AI 笔记洞察侧边栏",
			callback: () => void this.activateView(),
		});
		this.addCommand({
			id: "analyze-current-note",
			name: "分析当前笔记（相关笔记 / 总结 / 观点变迁）",
			callback: () => void this.runAnalysisOnActiveView(),
		});
		this.addCommand({
			id: "clear-ai-insights-cache",
			name: "清除 AI 洞察缓存",
			callback: () => {
				this.cache.clear();
				void this.refreshViews();
			},
		});
		this.addCommand({
			id: "rebuild-ai-insights-index",
			name: "重建 AI 洞察索引",
			callback: () => void this.rebuildIndex(),
		});
		this.addSettingTab(new AINoteInsightsSettingTab(this.app, this));

		const onNoteChanged = (file: TAbstractFile): void => {
			if (file.path === this.indexStore.indexPath) {
				this.indexStore.invalidate();
				return;
			}
			if (file instanceof TFile && file.extension === "md") this.scheduleIndex(file.path);
		};
		this.registerEvent(this.app.vault.on("create", onNoteChanged));
		this.registerEvent(this.app.vault.on("modify", onNoteChanged));
		this.registerEvent(this.app.vault.on("delete", (file) => {
			if (file instanceof TFile) {
				this.cancelScheduledIndex(file.path);
				void this.indexStore.remove(file.path);
			}
		}));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			if (file instanceof TFile) {
				this.cancelScheduledIndex(oldPath);
				void this.indexStore.remove(oldPath);
				if (file.extension === "md") this.scheduleIndex(file.path);
			}
		}));

		this.registerEvent(
			this.app.workspace.on("file-open", () => void this.refreshViews())
		);
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => void this.refreshViews())
		);
		const invalidateDisplay = (): void => void this.refreshViews();
		this.registerEvent(this.app.vault.on("create", invalidateDisplay));
		this.registerEvent(this.app.vault.on("delete", invalidateDisplay));
		this.registerEvent(this.app.vault.on("rename", invalidateDisplay));
		this.registerEvent(this.app.metadataCache.on("changed", invalidateDisplay));

		this.app.workspace.onLayoutReady(() => {
			void this.activateView();
			void this.indexStore.cleanupLegacy();
		});
	}

	async onunload(): Promise<void> {
		this.embeddingAbort.abort();
		for (const timer of this.indexTimers.values()) clearTimeout(timer);
		this.indexTimers.clear();
		this.app.workspace.detachLeavesOfType(AI_INSIGHTS_VIEW_TYPE);
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(AI_INSIGHTS_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
			await leaf.setViewState({ type: AI_INSIGHTS_VIEW_TYPE, active: false });
		}
		workspace.revealLeaf(leaf);
		await this.refreshViews();
	}

	async refreshViews(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(AI_INSIGHTS_VIEW_TYPE)) {
			if (leaf.view instanceof AIInsightsView) {
				await leaf.view.update();
			}
		}
	}

	async runAnalysisOnActiveView(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(AI_INSIGHTS_VIEW_TYPE)) {
			if (leaf.view instanceof AIInsightsView) {
				await leaf.view.runAnalysis();
			}
		}
	}

	isConfigured(): boolean {
		try {
			buildChatEndpoint(this.settings.baseUrl);
		} catch {
			return false;
		}
		return this.settings.model.trim().length > 0;
	}

	getCachedResult(file: TFile): AnalysisResult | null {
		const entry = this.cache.get(file.path);
		return this.isCacheValid(file, entry) ? entry.result : null;
	}

	async analyzeActive(
		file: TFile,
		onProgress?: (stage: ProgressStage) => void,
		signal?: AbortSignal
	): Promise<AnalysisResult> {
		if (!this.isConfigured()) {
			throw new AIRequestError("请先在插件设置中填写有效的 API 地址与模型名称");
		}
		const cached = this.cache.get(file.path);
		if (this.isCacheValid(file, cached)) return cached.result;

		await this.ensureIndex(file);
		const { entries } = await this.indexStore.list();
		const byPath = new Map(entries.map((entry) => [entry.path, entry]));
		let currentEntry = byPath.get(file.path);
		if (!currentEntry) {
			currentEntry = await this.indexStore.buildEntry(file);
			await this.indexStore.save(currentEntry);
		}

		const maxChars = Math.max(100, this.settings.maxCharsPerNote);
		const shortlist = rankIndexedEntries(
			{ ...currentEntry, content: currentEntry.snippet.slice(0, 800) },
			entries.filter((entry) => entry.path !== file.path),
			this.settings.maxCandidateNotes
		);
		if (isEmbeddingsEnabled(this.settings)) {
			void this.enrichEmbeddings(
				shortlist.map((entry) => entry.path),
				entries.map((entry) => entry.path)
			);
		}

		const current = entryToContext(currentEntry, maxChars);
		const candidates = shortlist.map((entry) => entryToContext(entry, maxChars));
		const client = new AIClient(this.settings);
		const result = await analyzeNote(
			current,
			candidates,
			(messages) => client.chat(messages, signal),
			this.settings.maxRelatedNotes,
			onProgress
		);
		if (signal?.aborted) throw new AIRequestError("分析已取消");
		const candidateMtimes = Object.fromEntries(
			candidates.map((note) => [note.path, note.mtime ?? 0])
		);
		this.cache.set(file.path, {
			key: this.buildCacheKey(file),
			result,
			candidateMtimes,
		});
		return result;
	}

	/** 仅当当前笔记、模型配置或入选候选笔记变化时重新分析，避免无关笔记改动导致缓存失效 */
	private isCacheValid(file: TFile, entry?: CacheEntry): entry is CacheEntry {
		if (!entry || entry.key !== this.buildCacheKey(file)) return false;
		for (const [path, mtime] of Object.entries(entry.candidateMtimes)) {
			const candidate = this.app.vault.getAbstractFileByPath(path);
			if (!(candidate instanceof TFile) || candidate.stat.mtime !== mtime) return false;
		}
		return true;
	}

	private buildCacheKey(file: TFile): string {
		const settingsKey = JSON.stringify({
			baseUrl: this.settings.baseUrl,
			model: this.settings.model,
			temperature: this.settings.temperature,
			maxCandidateNotes: this.settings.maxCandidateNotes,
			maxCharsPerNote: this.settings.maxCharsPerNote,
			maxRelatedNotes: this.settings.maxRelatedNotes,
			excludeFolders: this.settings.excludeFolders,
			embeddingBaseUrl: this.settings.embeddingBaseUrl,
			embeddingModel: this.settings.embeddingModel,
			embeddingApiKey: this.settings.embeddingApiKey,
			indexPath: this.settings.indexPath,
		});
		return `${file.path}@${file.stat.mtime}::${settingsKey}`;
	}

	private cancelScheduledIndex(path: string): void {
		const timer = this.indexTimers.get(path);
		if (timer) clearTimeout(timer);
		this.indexTimers.delete(path);
	}

	private scheduleIndex(path: string): void {
		if (isIndexFile(path, this.settings) || isPathExcluded(path, this.settings.excludeFolders)) return;
		this.cancelScheduledIndex(path);
		const timer = setTimeout(() => {
			this.indexTimers.delete(path);
			void this.indexNote(path);
		}, INDEX_DEBOUNCE_MS);
		this.indexTimers.set(path, timer);
	}

	private async indexNote(path: string): Promise<IndexEntry | null> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile) || file.extension !== "md") return null;
		if (isIndexFile(path, this.settings) || isPathExcluded(path, this.settings.excludeFolders)) return null;
		const existing = await this.indexStore.read(path);
		if (this.indexStore.isFresh(existing, file)) return existing;
		const entry = await this.indexStore.buildEntry(file);
		await this.tryEmbedEntry(entry);
		await this.indexStore.save(entry);
		return entry;
	}

	private async tryEmbedEntry(entry: IndexEntry): Promise<boolean> {
		if (!isEmbeddingsEnabled(this.settings)) return true;
		try {
			entry.embedding = await new EmbeddingClient(this.settings).embedOne(
				embeddingText(entry),
				this.embeddingAbort.signal
			);
			return true;
		} catch (error) {
			console.warn("[AI 笔记洞察] 生成向量失败，暂退回本地关键词检索", error);
			return false;
		}
	}

	/** 首次分析或设置变更时补齐全库轻量索引；向量索引在后台增量生成，不阻塞分析 */
	private async ensureIndex(currentFile: TFile): Promise<void> {
		const { entries, stalePaths } = await this.indexStore.list();
		const dirty = new Set(stalePaths);
		const byPath = new Map(entries.map((entry) => [entry.path, entry]));

		for (const entry of entries) {
			if (isIndexFile(entry.path, this.settings) || isPathExcluded(entry.path, this.settings.excludeFolders)) {
				dirty.add(entry.path);
				byPath.delete(entry.path);
			}
		}
		const files = this.app.vault
			.getMarkdownFiles()
			.filter(
				(file) =>
					!isIndexFile(file.path, this.settings) &&
					!isPathExcluded(file.path, this.settings.excludeFolders)
			);
		const updated: IndexEntry[] = [];
		for (const file of files) {
			const existing = byPath.get(file.path) ?? null;
			if (this.indexStore.isFresh(existing, file)) continue;
			const entry = await this.indexStore.buildEntry(file);
			updated.push(entry);
			byPath.set(file.path, entry);
		}
		if (dirty.size > 0) await this.indexStore.prune([...dirty]);
		if (updated.length > 0) await this.indexStore.saveMany(updated);
		if (isEmbeddingsEnabled(this.settings)) {
			const currentEntry = byPath.get(currentFile.path);
			if (currentEntry && !currentEntry.embedding?.length) {
				await this.tryEmbedEntry(currentEntry);
				if (currentEntry.embedding?.length) await this.indexStore.save(currentEntry);
			}
		}
	}

	/** 优先为候选笔记补齐向量，随后在后台补齐全库，跨设备复用已生成的索引 */
	private async enrichEmbeddings(priorityPaths: string[], allPaths: string[]): Promise<void> {
		if (this.embeddingBusy || this.embeddingAbort.signal.aborted) return;
		this.embeddingBusy = true;
		const seen = new Set<string>();
		const pending: string[] = [];
		for (const path of [...priorityPaths, ...allPaths]) {
			if (!seen.has(path)) {
				seen.add(path);
				pending.push(path);
			}
		}
		try {
			const client = new EmbeddingClient(this.settings);
			for (let i = 0; i < pending.length; i += EMBEDDING_BATCH_SIZE) {
				if (this.embeddingAbort.signal.aborted) break;
				const batchPaths: string[] = [];
				const batchTexts: string[] = [];
				for (const path of pending.slice(i, i + EMBEDDING_BATCH_SIZE)) {
					const entry = await this.indexStore.read(path);
					if (!entry || entry.embedding?.length || entry.embeddingModel !== this.settings.embeddingModel.trim()) {
						continue;
					}
					batchPaths.push(path);
					batchTexts.push(embeddingText(entry));
				}
				if (batchTexts.length === 0) continue;
				try {
					const vectors = await client.embed(batchTexts, this.embeddingAbort.signal);
					const updated: IndexEntry[] = [];
					for (let j = 0; j < batchPaths.length; j++) {
						const entry = await this.indexStore.read(batchPaths[j]);
						if (!entry) continue;
						entry.embedding = vectors[j];
						entry.embeddingModel = this.settings.embeddingModel.trim();
						updated.push(entry);
					}
					if (updated.length) await this.indexStore.saveMany(updated);
				} catch (error) {
					console.warn("[AI 笔记洞察] 批量生成向量失败，稍后重试", error);
					break;
				}
			}
		} finally {
			this.embeddingBusy = false;
		}
	}

	async rebuildIndex(): Promise<void> {
		const indexFile = this.app.vault.getAbstractFileByPath(this.indexStore.indexPath);
		if (indexFile instanceof TFile) await this.app.vault.delete(indexFile);
		this.indexStore.invalidate();
		const files = this.app.vault
			.getMarkdownFiles()
			.filter(
				(file) =>
					!isIndexFile(file.path, this.settings) &&
					!isPathExcluded(file.path, this.settings.excludeFolders)
			);
		const rebuilt: IndexEntry[] = [];
		for (const file of files) rebuilt.push(await this.indexStore.buildEntry(file));
		await this.indexStore.saveMany(rebuilt);
		if (isEmbeddingsEnabled(this.settings)) {
			void this.enrichEmbeddings([], files.map((file) => file.path));
		}
		this.cache.clear();
		await this.refreshViews();
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		await this.refreshViews();
	}
}
