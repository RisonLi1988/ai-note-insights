import type { CachedMetadata, MetadataCache, TFile, Vault } from "obsidian";
import type { NoteContext } from "./types";

export interface ContextOptions {
	maxCandidateNotes: number;
	maxCharsPerNote: number;
	excludeFolders: string[];
}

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

/** 当候选超出上限时，按时间轴均匀采样，保留各个时期的笔记 */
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

/** 收集当前笔记与时间轴上均匀采样的候选笔记 */
export async function gatherContexts(
	currentFile: TFile,
	vault: Vault,
	metadataCache: MetadataCache,
	options: ContextOptions
): Promise<{ current: NoteContext; candidates: NoteContext[] }> {
	const files = vault
		.getMarkdownFiles()
		.filter((file) => !isPathExcluded(file.path, options.excludeFolders));
	const maxChars = Math.max(100, options.maxCharsPerNote);

	const contexts: NoteContext[] = [];
	for (const file of files) {
		const cache = metadataCache.getFileCache(file);
		const { created, createdTs } = getCreatedInfo(file, cache);
		const content = stripFrontmatter(await vault.cachedRead(file)).slice(0, maxChars);
		contexts.push({
			path: file.path,
			title: toTitle(file.path),
			created,
			createdTs,
			content,
		});
	}
	contexts.sort((a, b) => a.createdTs - b.createdTs || a.path.localeCompare(b.path));

	const current =
		contexts.find((context) => context.path === currentFile.path) ?? {
			path: currentFile.path,
			title: toTitle(currentFile.path),
			...getCreatedInfo(currentFile, metadataCache.getFileCache(currentFile)),
			content: stripFrontmatter(await vault.cachedRead(currentFile)).slice(0, maxChars),
		};
	const candidates = sampleCandidates(
		contexts.filter((context) => context.path !== current.path),
		options.maxCandidateNotes
	);
	return { current, candidates };
}

/** 用于判断知识库内容是否发生变化，从而决定缓存是否失效 */
export function buildVaultSignature(files: TFile[]): string {
	return files
		.map((file) => `${file.path}@${file.stat.mtime}`)
		.sort()
		.join("|");
}
