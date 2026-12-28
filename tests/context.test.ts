import { describe, expect, it } from "vitest";
import type { CachedMetadata, MetadataCache, TFile, Vault } from "obsidian";
import {
	COARSE_SNIPPET_CHARS,
	gatherContexts,
	getCreatedInfo,
	isPathExcluded,
	sampleCandidates,
	stripFrontmatter,
} from "../src/context";
import type { NoteContext } from "../src/types";

function file(path: string, ctime: number, mtime = ctime): TFile {
	return { path, stat: { ctime, mtime } } as unknown as TFile;
}

function context(path: string, createdTs: number): NoteContext {
	return {
		path,
		title: path,
		created: new Date(createdTs).toISOString().slice(0, 10),
		createdTs,
		content: "",
	};
}

describe("上下文工具", () => {
	it("剥离 YAML frontmatter", () => {
		expect(stripFrontmatter("---\ntags: [a]\n---\n正文")).toBe("正文");
		expect(stripFrontmatter("没有 frontmatter")).toBe("没有 frontmatter");
	});

	it("优先读取 frontmatter 创建日期，否则使用 ctime", () => {
		const cached = { frontmatter: { created: "2023-05-10" } } as CachedMetadata;
		expect(getCreatedInfo(file("a.md", 1700000000000), cached).created).toBe("2023-05-10");
		expect(getCreatedInfo(file("b.md", 1700000000000), null).created).toBe("2023-11-14");
	});

	it("按前缀排除文件夹，不误伤同名前缀目录", () => {
		const excluded = ["Templates", "Archive/2025"];
		expect(isPathExcluded("Templates/模板.md", excluded)).toBe(true);
		expect(isPathExcluded("Archive/2025/旧.md", excluded)).toBe(true);
		expect(isPathExcluded("Templates2/笔记.md", excluded)).toBe(false);
	});
});

describe("sampleCandidates", () => {
	it("按时间轴均匀采样，保留首尾与中间时段", () => {
		const notes = Array.from({ length: 10 }, (_, i) => context(`${i}.md`, i * 1000));
		const sampled = sampleCandidates(notes, 3);
		expect(sampled.map((n) => n.path)).toEqual(["0.md", "5.md", "9.md"]);
		expect(sampleCandidates(notes, 0)).toEqual([]);
		expect(sampleCandidates(notes, 20)).toHaveLength(10);
	});
});

describe("gatherContexts", () => {
	it("排除指定目录、截断正文、按创建时间排序并采样候选", async () => {
		const files = [
			file("新.md", 3000, 3),
			file("旧.md", 1000, 1),
			file("中.md", 2000, 2),
			file("Templates/模板.md", 500, 0),
		];
		const contents: Record<string, string> = {
			"新.md": "---\ncreated: 2024-01-03\n---\n当前正文内容",
			"旧.md": "旧观点".repeat(100),
			"中.md": "中间观点",
			"Templates/模板.md": "模板",
		};
		const vault = {
			getMarkdownFiles: () => files,
			cachedRead: async (f: TFile) => contents[f.path] ?? "",
		} as unknown as Vault;
		const metadataCache = {
			getFileCache: (f: TFile) =>
				f.path === "新.md"
					? ({ frontmatter: { created: "2024-01-03" } } as CachedMetadata)
					: null,
		} as unknown as MetadataCache;

		const { current, candidates } = await gatherContexts(files[0], vault, metadataCache, {
			maxCandidateNotes: 2,
			maxCharsPerNote: 100,
			excludeFolders: ["Templates"],
		});
		expect(current.path).toBe("新.md");
		expect(current.content).toBe("当前正文内容");
		expect(current.created).toBe("2024-01-03");
		expect(candidates.map((c) => c.path)).toEqual(["旧.md", "中.md"]);
		expect(candidates[0].content).toHaveLength(100);
		expect(candidates[0].mtime).toBe(1);
	});

	it("只对入选候选读取长正文，其余笔记仅加载粗排摘要", async () => {
		const files = [
			file("当前.md", 5000, 5),
			file("相关.md", 4000, 4),
			file("无关1.md", 1000, 1),
			file("无关2.md", 2000, 2),
			file("无关3.md", 3000, 3),
		];
		const longBody = "知识管理与长期思考".repeat(100);
		const contents: Record<string, string> = {
			"当前.md": "知识管理与长期思考",
			"相关.md": longBody,
		};
		const readPaths: string[] = [];
		const vault = {
			getMarkdownFiles: () => files,
			cachedRead: async (f: TFile) => {
				readPaths.push(f.path);
				return contents[f.path] ?? "烘焙与旅行话题";
			},
		} as unknown as Vault;
		const metadataCache = { getFileCache: () => null } as unknown as MetadataCache;

		const { current, candidates } = await gatherContexts(files[0], vault, metadataCache, {
			maxCandidateNotes: 1,
			maxCharsPerNote: 800,
			excludeFolders: [],
		});
		expect(current.content).toBe("知识管理与长期思考");
		expect(candidates.map((c) => c.path)).toEqual(["相关.md"]);
		expect(candidates[0].content).toHaveLength(800);
		// 首轮每篇读一次；仅相关.md 为精排再读一次
		expect(readPaths.filter((p) => p === "相关.md")).toHaveLength(2);
		expect(readPaths.filter((p) => p === "无关1.md")).toHaveLength(1);
		expect(COARSE_SNIPPET_CHARS).toBeLessThan(800);
	});
});
