import { Plugin, TFile } from "obsidian";
import { AIClient, AIRequestError, buildChatEndpoint } from "./ai-client";
import { analyzeNote, type ProgressStage } from "./analyzer";
import { gatherContexts } from "./context";
import { DEFAULT_SETTINGS, type AIPluginSettings } from "./settings";
import { AINoteInsightsSettingTab } from "./settings-tab";
import type { AnalysisResult } from "./types";
import { AI_INSIGHTS_VIEW_TYPE, AIInsightsView } from "./view";

interface CacheEntry {
	key: string;
	result: AnalysisResult;
	candidateMtimes: Record<string, number>;
}

export default class AINoteInsightsPlugin extends Plugin {
	settings: AIPluginSettings = { ...DEFAULT_SETTINGS };
	private cache = new Map<string, CacheEntry>();

	async onload(): Promise<void> {
		await this.loadSettings();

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
		this.addSettingTab(new AINoteInsightsSettingTab(this.app, this));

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
		});
	}

	async onunload(): Promise<void> {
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

		const { current, candidates } = await gatherContexts(
			file,
			this.app.vault,
			this.app.metadataCache,
			this.settings
		);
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
		});
		return `${file.path}@${file.stat.mtime}::${settingsKey}`;
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		await this.refreshViews();
	}
}
