import type { CachedMetadata, MetadataCache, TFile, Vault } from "obsidian";
import { rankNotes } from "./ranking";
import type { NoteContext } from "./types";

export interface ContextOptions {
	maxCandidateNotes: number;
	maxCharsPerNote: number;
	excludeFolders: string[];
}

/** 本地粗排阶段每篇笔记只取的开头字符数，避免为全库加载长正文 */
export const COARSE_SNIPPET_CHARS = 300;

export function stripFrontmatter(content: string): string {
	return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

export function isPathExcluded(path: string, excludeFolders: string[]): boolean {
	const normalized = path.replace(/^\/+/, "").replace(/\\/g, "/");
	return excludeFolders.some((folder) => {
		const clean = folder.trim().replace(/^\/+|\/+$/g, "").replace(/\\/g, "/");
		if (!clean) return false;
		return normalized === clean || normalized.startsWith(`${clean}/`);
	});
}

/** 优先使用 frontmatter 中的创建日期，否则退回文件系统的 ctime */
export function getCreatedInfo(
	file: TFile,
	cache: CachedMetadata | null
): { created: string; createdTs: number } {
	const frontmatter = cache?.frontmatter;
	const fields = [
		frontmatter?.created,
		frontmatter?.date,
		frontmatter?.createdAt,
		frontmatter?.["创建时间"],
	];
	for (const value of fields) {
		const ts = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
		if (Number.isFinite(ts) && ts > 0) {
			return { created: new Date(ts).toISOString().slice(0, 10), createdTs: ts };
		}
	}
	const ctime = file.stat?.ctime ?? 0;
	if (ctime > 0) {
		return { created: new Date(ctime).toISOString().slice(0, 10), createdTs: ctime };
	}
	return { created: "", createdTs: 0 };
}

function toTitle(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1);
	return name.replace(/\.md$/i, "");
}

/** 当候选超出上限时，按时间轴均匀采样，保留首尾与中间时段 */
export function sampleCandidates(sorted: NoteContext[], limit: number): NoteContext[] {
	if (limit <= 0) return [];
	if (sorted.length <= limit) return [...sorted];
	if (limit === 1) return [sorted[0]];
	const result: NoteContext[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < limit; i++) {
		const index = Math.round((i * (sorted.length - 1)) / (limit - 1));
		const note = sorted[index];
		if (note && !seen.has(note.path)) {
			seen.add(note.path);
			result.push(note);
		}
	}
	return result;
}

/**
 * 两阶段收集上下文：
 * 1. 全库只加载每篇笔记前 300 字做本地 BM25 粗排（不消耗 token）；
 * 2. 仅对入选候选读取较长正文，供 AI 精排与观点变迁使用。
 */
export async function gatherContexts(
	currentFile: TFile,
	vault: Vault,
	metadataCache: MetadataCache,
	options: ContextOptions
): Promise<{ current: NoteContext; candidates: NoteContext[] }> {
	const files = vault
		.getMarkdownFiles()
		.filter((file) => !isPathExcluded(file.path, options.excludeFolders));
	const fileByPath = new Map(files.map((file) => [file.path, file]));
	const maxChars = Math.max(100, options.maxCharsPerNote);

	const briefs: NoteContext[] = [];
	let currentRaw = "";
	for (const file of files) {
		const cache = metadataCache.getFileCache(file);
		const { created, createdTs } = getCreatedInfo(file, cache);
		const raw = stripFrontmatter(await vault.cachedRead(file));
		if (file.path === currentFile.path) currentRaw = raw;
		briefs.push({
			path: file.path,
			title: toTitle(file.path),
			created,
			createdTs,
			content: raw.slice(0, COARSE_SNIPPET_CHARS),
			mtime: file.stat?.mtime ?? 0,
		});
	}

	const currentBrief = briefs.find((brief) => brief.path === currentFile.path) ?? {
		path: currentFile.path,
		title: toTitle(currentFile.path),
		...getCreatedInfo(currentFile, metadataCache.getFileCache(currentFile)),
		content: "",
		mtime: currentFile.stat?.mtime ?? 0,
	};
	const shortlist = rankNotes(
		currentBrief,
		briefs.filter((brief) => brief.path !== currentBrief.path),
		options.maxCandidateNotes
	);

	const candidates: NoteContext[] = [];
	for (const brief of shortlist) {
		let content = brief.content;
		if (maxChars > content.length) {
			const file = fileByPath.get(brief.path);
			if (file) content = stripFrontmatter(await vault.cachedRead(file)).slice(0, maxChars);
		}
		candidates.push({ ...brief, content: content.slice(0, maxChars) });
	}

	const current: NoteContext = {
		...currentBrief,
		content: (currentRaw || stripFrontmatter(await vault.cachedRead(currentFile))).slice(0, maxChars),
	};
	return { current, candidates };
}
