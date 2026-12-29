import { TFile, type MetadataCache, type Vault } from "obsidian";
import { getCreatedInfo } from "./context";
import { isEmbeddingsEnabled } from "./embeddings";
import { DEFAULT_INDEX_PATH, type AIPluginSettings } from "./settings";
import type { NoteContext } from "./types";

export interface IndexEntry {
	path: string;
	title: string;
	created: string;
	createdTs: number;
	mtime: number;
	tags: string[];
	links: string[];
	headings: string[];
	snippet: string;
	/** 量化后的语义向量，未启用 Embeddings 时为空 */
	embedding?: number[];
	embeddingModel?: string;
	indexSignature: string;
}

export const SNIPPET_CHARS = 2000;
export const EMBEDDING_INPUT_CHARS = 800;
export { DEFAULT_INDEX_PATH };
const HEADER = "# AI 笔记洞察索引\n> 由 AI 笔记洞察插件自动生成，请勿手动修改。\n";
const SECTION_PREFIX = "## 路径: ";
const SNIPPET_FENCE = "```text";

export function buildIndexSignature(settings: AIPluginSettings): string {
	const model = isEmbeddingsEnabled(settings) ? settings.embeddingModel.trim() : "none";
	return `${model}::${Math.max(100, settings.maxCharsPerNote)}`;
}

export function isIndexFile(path: string, settings: AIPluginSettings): boolean {
	return path === (settings.indexPath.trim() || DEFAULT_INDEX_PATH);
}

function parseTagValue(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap((item) => parseTagValue(item));
	if (typeof value === "number") return [String(value)];
	if (typeof value !== "string") return [];
	return value
		.split(/[\s,，]+/)
		.map((tag) => tag.replace(/^#/, "").trim())
		.filter(Boolean);
}

/** 提取标题、标签、双链、标题层级与正文片段，全部在本地完成 */
export function extractFeatures(
	content: string,
	frontmatter: Record<string, unknown> | null
): { tags: string[]; links: string[]; headings: string[]; snippet: string } {
	const noFrontmatter = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
	const noCode = noFrontmatter.replace(/```[\s\S]*?```/g, " ");
	const tags = new Set<string>([
		...parseTagValue(frontmatter?.tags),
		...parseTagValue(frontmatter?.tag),
	]);
	for (const match of noCode.matchAll(/(?:^|\s)#([\u4e00-\u9fff\w/-]+)/g)) {
		tags.add(match[1]);
	}
	const links = new Set<string>();
	for (const match of noCode.matchAll(/\[\[([^\]]+)\]\]/g)) {
		const target = match[1].split("|")[0].split("#")[0].trim();
		if (target) links.add(target);
	}
	const headings = noCode
		.split("\n")
		.map((line) => line.match(/^#{1,6}\s+(.+?)\s*#*$/)?.[1]?.trim())
		.filter((line): line is string => Boolean(line));
	const snippet = noCode.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ").trim().slice(0, SNIPPET_CHARS);
	return { tags: [...tags], links: [...links], headings, snippet };
}

export function embeddingText(entry: Pick<IndexEntry, "title" | "tags" | "headings" | "snippet">): string {
	return [
		entry.title,
		entry.tags.join(" "),
		entry.headings.join(" "),
		entry.snippet.slice(0, EMBEDDING_INPUT_CHARS),
	]
		.filter(Boolean)
		.join("\n")
		.slice(0, EMBEDDING_INPUT_CHARS + 300);
}

export function entryToContext(entry: IndexEntry, maxChars: number): NoteContext {
	return {
		path: entry.path,
		title: entry.title,
		created: entry.created,
		createdTs: entry.createdTs,
		content: entry.snippet.slice(0, maxChars),
		mtime: entry.mtime,
	};
}

function splitMeta(value: string): string[] {
	return value ? value.split(",").map((item) => item.trim()).filter(Boolean) : [];
}

/** 将索引序列化为单个可读的 Markdown 文件；正文放在代码块中避免与索引结构混淆 */
export function serializeIndex(entries: IndexEntry[]): string {
	const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
	const parts = [HEADER];
	for (const entry of sorted) {
		const meta = [
			`- 标题: ${entry.title}`,
			`- 创建: ${entry.created}|${entry.createdTs}`,
			`- 修改: ${entry.mtime}`,
			`- 签名: ${entry.indexSignature}`,
			`- 标签: ${entry.tags.join(", ")}`,
			`- 双链: ${entry.links.join(", ")}`,
			`- 标题层级: ${entry.headings.join(" | ")}`,
		];
		if (entry.embedding?.length) meta.push(`- 向量: ${entry.embedding.join(",")}`);
		parts.push(
			`${SECTION_PREFIX}${entry.path}\n${meta.join("\n")}\n${SNIPPET_FENCE}\n${entry.snippet}\n\`\`\`\n`
		);
	}
	return parts.join("\n");
}

/** 解析单文件 Markdown 索引，兼容缺失字段与空文件 */
export function parseIndex(markdown: string): IndexEntry[] {
	const sections = markdown.split(new RegExp(`^${SECTION_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m"));
	const entries: IndexEntry[] = [];
	for (const rawSection of sections.slice(1)) {
		const newline = rawSection.indexOf("\n");
		if (newline === -1) continue;
		const path = rawSection.slice(0, newline).trim();
		if (!path) continue;
		const body = rawSection.slice(newline + 1);
		const fenceStart = body.indexOf(`${SNIPPET_FENCE}\n`);
		if (fenceStart === -1) continue;
		const metaText = body.slice(0, fenceStart);
		const snippetStart = fenceStart + SNIPPET_FENCE.length + 1;
		const fenceEnd = body.indexOf("\n```", snippetStart);
		const snippet = (fenceEnd === -1 ? body.slice(snippetStart) : body.slice(snippetStart, fenceEnd)).trim();
		const meta = new Map<string, string>();
		for (const line of metaText.split("\n")) {
			const match = line.match(/^- ([^:]+): (.*)$/);
			if (match) meta.set(match[1], match[2]);
		}
		const createdParts = (meta.get("创建") ?? "|0").split("|");
		const createdTs = Number(createdParts[1]) || 0;
		const created = createdParts[0] || (createdTs ? new Date(createdTs).toISOString().slice(0, 10) : "");
		const vectorRaw = meta.get("向量");
		const signature = meta.get("签名") ?? "";
		const signatureModel = signature.split("::")[0];
		entries.push({
			path,
			title: meta.get("标题") ?? "",
			created,
			createdTs,
			mtime: Number(meta.get("修改")) || 0,
			indexSignature: signature,
			tags: splitMeta(meta.get("标签") ?? ""),
			links: splitMeta(meta.get("双链") ?? ""),
			headings: (meta.get("标题层级") ?? "").split(" | ").filter(Boolean),
			snippet,
			embedding: vectorRaw ? vectorRaw.split(",").map(Number).filter(Number.isFinite) : undefined,
			embeddingModel: signatureModel && signatureModel !== "none" ? signatureModel : undefined,
		});
	}
	return entries;
}

/** 单文件 Markdown 索引保存在笔记库内，随库同步、多设备共享 */
export class IndexStore {
	private cache: Map<string, IndexEntry> | null = null;

	constructor(
		private readonly vault: Vault,
		private readonly metadataCache: MetadataCache,
		private readonly getSettings: () => AIPluginSettings,
		private readonly configDir = ".obsidian"
	) {}

	get indexPath(): string {
		return this.getSettings().indexPath.trim() || DEFAULT_INDEX_PATH;
	}

	invalidate(): void {
		this.cache = null;
	}

	async load(force = false): Promise<Map<string, IndexEntry>> {
		if (this.cache && !force) return this.cache;
		const file = this.vault.getAbstractFileByPath(this.indexPath);
		if (!(file instanceof TFile)) {
			this.cache = new Map();
			return this.cache;
		}
		const markdown = await this.vault.cachedRead(file);
		const entries = parseIndex(markdown);
		this.cache = new Map(entries.map((entry) => [entry.path, entry]));
		return this.cache;
	}

	async read(notePath: string): Promise<IndexEntry | null> {
		const cache = await this.load();
		return cache.get(notePath) ?? null;
	}

	async list(): Promise<{ entries: IndexEntry[]; stalePaths: string[] }> {
		const cache = await this.load(true);
		const entries: IndexEntry[] = [];
		const stalePaths: string[] = [];
		for (const entry of cache.values()) {
			const target = this.vault.getAbstractFileByPath(entry.path);
			if (!(target instanceof TFile)) {
				stalePaths.push(entry.path);
				continue;
			}
			entries.push(entry);
		}
		return { entries, stalePaths };
	}

	async save(entry: IndexEntry): Promise<void> {
		const cache = await this.load();
		cache.set(entry.path, entry);
		await this.flush(cache);
	}

	async saveMany(updated: IndexEntry[]): Promise<void> {
		const cache = await this.load();
		for (const entry of updated) cache.set(entry.path, entry);
		await this.flush(cache);
	}

	async remove(notePath: string): Promise<void> {
		const cache = await this.load();
		if (!cache.delete(notePath)) return;
		await this.flush(cache);
	}

	async prune(paths: string[]): Promise<void> {
		const cache = await this.load();
		let changed = false;
		for (const path of paths) {
			if (cache.delete(path)) changed = true;
		}
		if (changed) await this.flush(cache);
	}

	private async flush(cache: Map<string, IndexEntry>): Promise<void> {
		const content = serializeIndex([...cache.values()]);
		const existing = this.vault.getAbstractFileByPath(this.indexPath);
		if (existing instanceof TFile) {
			await this.vault.modify(existing, content);
			return;
		}
		await this.ensureFolder(this.indexPath);
		try {
			await this.vault.create(this.indexPath, content);
		} catch {
			const created = this.vault.getAbstractFileByPath(this.indexPath);
			if (created instanceof TFile) await this.vault.modify(created, content);
			else throw new Error(`无法写入索引文件：${this.indexPath}`);
		}
	}

	isFresh(entry: IndexEntry | null, file: TFile): entry is IndexEntry {
		if (!entry) return false;
		const settings = this.getSettings();
		if (entry.mtime !== file.stat.mtime) return false;
		if (entry.indexSignature !== buildIndexSignature(settings)) return false;
		if (isEmbeddingsEnabled(settings) && !entry.embedding?.length) return false;
		return true;
	}

	async buildEntry(file: TFile, embedding?: number[]): Promise<IndexEntry> {
		const settings = this.getSettings();
		const cache = this.metadataCache.getFileCache(file);
		const { created, createdTs } = getCreatedInfo(file, cache);
		const raw = await this.vault.cachedRead(file);
		const features = extractFeatures(raw, cache?.frontmatter ?? null);
		const name = file.path.slice(file.path.lastIndexOf("/") + 1);
		return {
			path: file.path,
			title: name.replace(/\.md$/i, ""),
			created,
			createdTs,
			mtime: file.stat.mtime,
			...features,
			embedding,
			embeddingModel: isEmbeddingsEnabled(settings)
				? settings.embeddingModel.trim()
				: undefined,
			indexSignature: buildIndexSignature(settings),
		};
	}

	/** 清理 1.0.4 及之前保存在插件目录下的旧版 JSON 索引 */
	async cleanupLegacy(): Promise<void> {
		const legacyPrefix = `${this.configDir.replace(/\/+$/, "")}/plugins/ai-note-insights/index/`;
		for (const file of this.vault.getFiles()) {
			if (file.path.startsWith(legacyPrefix) && file.path.endsWith(".json")) {
				await this.vault.delete(file);
			}
		}
	}

	private async ensureFolder(filePath: string): Promise<void> {
		const parts = filePath.split("/").slice(0, -1);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			const existing = this.vault.getAbstractFileByPath(current);
			if (!existing) {
				try {
					await this.vault.createFolder(current);
				} catch {
					// 并发创建时忽略已存在错误
				}
			}
		}
	}
}
