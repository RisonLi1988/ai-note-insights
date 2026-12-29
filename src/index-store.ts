import { TFile, type MetadataCache, type Vault } from "obsidian";
import { getCreatedInfo } from "./context";
import { isEmbeddingsEnabled } from "./embeddings";
import type { AIPluginSettings } from "./settings";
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

export function buildIndexSignature(settings: AIPluginSettings): string {
	const model = isEmbeddingsEnabled(settings) ? settings.embeddingModel.trim() : "none";
	return `${model}::${Math.max(100, settings.maxCharsPerNote)}`;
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

/** 将索引按「一篇笔记一个 JSON 文件」保存在库内，便于多端同步且避免单文件冲突 */
export class IndexStore {
	private readonly baseDir: string;

	constructor(
		private readonly vault: Vault,
		private readonly metadataCache: MetadataCache,
		private readonly getSettings: () => AIPluginSettings,
		configDir = ".obsidian"
	) {
		this.baseDir = `${configDir.replace(/\/+$/, "")}/plugins/ai-note-insights/index`;
	}

	getIndexPath(notePath: string): string {
		return `${this.baseDir}/${notePath}.json`;
	}

	isIndexPath(path: string): boolean {
		return path.startsWith(`${this.baseDir}/`) && path.endsWith(".json");
	}

	async read(notePath: string): Promise<IndexEntry | null> {
		const file = this.vault.getAbstractFileByPath(this.getIndexPath(notePath));
		if (!(file instanceof TFile)) return null;
		try {
			const parsed = JSON.parse(await this.vault.cachedRead(file)) as IndexEntry;
			return parsed && typeof parsed.path === "string" ? parsed : null;
		} catch {
			return null;
		}
	}

	async save(entry: IndexEntry): Promise<void> {
		const indexPath = this.getIndexPath(entry.path);
		await this.ensureFolder(indexPath);
		const content = JSON.stringify(entry);
		const existing = this.vault.getAbstractFileByPath(indexPath);
		if (existing instanceof TFile) {
			await this.vault.modify(existing, content);
		} else {
			try {
				await this.vault.create(indexPath, content);
			} catch {
				const created = this.vault.getAbstractFileByPath(indexPath);
				if (created instanceof TFile) await this.vault.modify(created, content);
				else throw new Error(`无法写入索引文件：${indexPath}`);
			}
		}
	}

	async remove(notePath: string): Promise<void> {
		const file = this.vault.getAbstractFileByPath(this.getIndexPath(notePath));
		if (file instanceof TFile) await this.vault.delete(file);
	}

	async list(): Promise<{ entries: IndexEntry[]; staleIndexPaths: string[] }> {
		const entries: IndexEntry[] = [];
		const staleIndexPaths: string[] = [];
		for (const file of this.vault.getFiles()) {
			if (!this.isIndexPath(file.path)) continue;
			let entry: IndexEntry | null = null;
			try {
				entry = JSON.parse(await this.vault.cachedRead(file)) as IndexEntry;
			} catch {
				staleIndexPaths.push(file.path);
				continue;
			}
			const target = entry?.path ? this.vault.getAbstractFileByPath(entry.path) : null;
			if (!(target instanceof TFile)) {
				staleIndexPaths.push(file.path);
				continue;
			}
			entries.push(entry);
		}
		return { entries, staleIndexPaths };
	}

	async prune(staleIndexPaths: string[]): Promise<void> {
		for (const path of staleIndexPaths) {
			const file = this.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await this.vault.delete(file);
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
