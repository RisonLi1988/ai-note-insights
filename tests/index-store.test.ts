import { describe, expect, it } from "vitest";
import {
	buildIndexSignature,
	DEFAULT_INDEX_PATH,
	embeddingText,
	entryToContext,
	extractFeatures,
	IndexStore,
	isIndexFile,
	parseIndex,
	serializeIndex,
	type IndexEntry,
} from "../src/index-store";
import { DEFAULT_SETTINGS, type AIPluginSettings } from "../src/settings";
import type { MetadataCache, Vault } from "obsidian";
import { TFile } from "./obsidian-stub";

function makeVault(notes: Record<string, string>, extraJson: Record<string, string> = {}) {
	const files = new Map<string, TFile>();
	const contents = new Map<string, string>();
	for (const [path, content] of Object.entries({ ...notes, ...extraJson })) {
		const file = new TFile({
			path,
			extension: path.endsWith(".md") ? "md" : "json",
			stat: { ctime: 1000, mtime: 1000 },
		});
		files.set(path, file);
		contents.set(path, content);
	}
	const vault = {
		configDir: ".obsidian",
		getAbstractFileByPath: (path: string) => files.get(path) ?? null,
		getFiles: () => [...files.values()],
		cachedRead: async (file: TFile) => contents.get(file.path) ?? "",
		create: async (path: string, content: string) => {
			const file = new TFile({ path, extension: path.endsWith(".md") ? "md" : "json", stat: { ctime: 1000, mtime: 1000 } });
			files.set(path, file);
			contents.set(path, content);
			return file;
		},
		modify: async (file: TFile, content: string) => {
			contents.set(file.path, content);
		},
		delete: async (file: TFile) => {
			files.delete(file.path);
			contents.delete(file.path);
		},
		createFolder: async () => null,
	} as unknown as Vault;
	const metadataCache = { getFileCache: () => null } as unknown as MetadataCache;
	return { vault, files, contents, metadataCache };
}

function makeEntry(path: string, overrides: Partial<IndexEntry> = {}): IndexEntry {
	return {
		path,
		title: path.replace(/\.md$/, ""),
		created: "2025-01-01",
		createdTs: 1735689600000,
		mtime: 1000,
		tags: ["知识管理"],
		links: ["相关"],
		headings: ["核心观点"],
		snippet: "# 核心观点\n正文内容\n## 二级标题",
		indexSignature: "none::1200",
		...overrides,
	};
}

describe("索引特征与 Markdown 序列化", () => {
	it("提取标签、双链、标题层级并跳过代码块与 frontmatter", () => {
		const features = extractFeatures(
			"---\ntags: [知识, AI]\n---\n# 核心观点\n正文含 #方法论 与 [[相关笔记|别名]]\n```\n#假标签 [[假链接]]\n```",
			{ tags: ["知识", "AI"] }
		);
		expect(features.tags).toContain("知识");
		expect(features.tags).toContain("方法论");
		expect(features.tags).not.toContain("假标签");
		expect(features.links).toEqual(["相关笔记"]);
		expect(features.headings).toContain("核心观点");
		expect(features.snippet).not.toContain("假链接");
	});

	it("单文件 Markdown 往返解析保留向量、标签与含标题的正文", () => {
		const entries = [
			makeEntry("日记/今天.md", { embedding: [100, -250, 0], embeddingModel: "nomic-embed-text", indexSignature: "nomic-embed-text::1200" }),
			makeEntry("读书/笔记.md", { tags: [], links: [] }),
		];
		const markdown = serializeIndex(entries);
		expect(markdown.startsWith("# AI 笔记洞察索引")).toBe(true);
		expect(markdown).toContain("## 路径: 日记/今天.md");
		expect(parseIndex(markdown)).toEqual(entries.sort((a, b) => a.path.localeCompare(b.path)));
	});
});

describe("IndexStore 单文件索引", () => {
	it("索引文件位于笔记库根目录且排除自身", () => {
		expect(DEFAULT_INDEX_PATH).toBe("AI 笔记洞察索引.md");
		expect(isIndexFile("AI 笔记洞察索引.md", DEFAULT_SETTINGS)).toBe(true);
		expect(isIndexFile("日记/今天.md", DEFAULT_SETTINGS)).toBe(false);
	});

	it("支持保存、读取、批量更新、删除与失效条目清理", async () => {
		const { vault, files, contents, metadataCache } = makeVault({
			"日记/今天.md": "# 观点\n知识管理",
			"已删除.md": "旧内容",
		});
		const settings: AIPluginSettings = { ...DEFAULT_SETTINGS };
		const store = new IndexStore(vault, metadataCache, () => settings);
		const note = files.get("日记/今天.md") as unknown as TFile;
		const entry = await store.buildEntry(note as never);
		const stale = await store.buildEntry(files.get("已删除.md") as never);
		await store.saveMany([entry, stale]);

		expect(files.has(DEFAULT_INDEX_PATH)).toBe(true);
		expect(contents.get(DEFAULT_INDEX_PATH)).toContain("## 路径: 日记/今天.md");
		expect(await store.read("日记/今天.md")).toMatchObject({ path: "日记/今天.md", title: "今天" });

		files.delete("已删除.md");
		const { entries, stalePaths } = await store.list();
		expect(entries.map((item) => item.path)).toEqual(["日记/今天.md"]);
		expect(stalePaths).toEqual(["已删除.md"]);
		await store.prune(stalePaths);
		expect(contents.get(DEFAULT_INDEX_PATH)).not.toContain("已删除.md");

		await store.remove("日记/今天.md");
		expect(await store.read("日记/今天.md")).toBeNull();
	});

	it("修改时间或签名变化时索引不再新鲜", async () => {
		const { vault, files, metadataCache } = makeVault({ "a.md": "内容" });
		const settings: AIPluginSettings = { ...DEFAULT_SETTINGS };
		const store = new IndexStore(vault, metadataCache, () => settings);
		const note = files.get("a.md") as unknown as TFile;
		const entry = await store.buildEntry(note as never);
		expect(buildIndexSignature(settings)).toBe(entry.indexSignature);
		expect(store.isFresh(entry, note as never)).toBe(true);

		note.stat.mtime = 2000;
		expect(store.isFresh(entry, note as never)).toBe(false);
		note.stat.mtime = 1000;
		settings.maxCharsPerNote = 2400;
		expect(store.isFresh(entry, note as never)).toBe(false);
	});

	it("条目可转换为分析上下文与向量输入，并清理旧版 JSON 索引", async () => {
		const legacyPath = ".obsidian/plugins/ai-note-insights/index/旧.md.json";
		const { vault, files, metadataCache } = makeVault(
			{ "a.md": "# 标题\n正文内容" },
			{ [legacyPath]: "{}" }
		);
		const store = new IndexStore(vault, metadataCache, () => DEFAULT_SETTINGS);
		const entry: IndexEntry = await store.buildEntry(files.get("a.md") as never);
		entry.embedding = [100, 200];
		expect(entryToContext(entry, 1200)).toMatchObject({ path: "a.md", content: "# 标题\n正文内容", mtime: 1000 });
		expect(embeddingText(entry)).toContain("标题");

		await store.cleanupLegacy();
		expect(files.has(legacyPath)).toBe(false);
	});
});
