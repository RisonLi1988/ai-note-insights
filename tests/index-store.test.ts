import { describe, expect, it } from "vitest";
import {
	buildIndexSignature,
	embeddingText,
	entryToContext,
	extractFeatures,
	IndexStore,
	type IndexEntry,
} from "../src/index-store";
import { DEFAULT_SETTINGS, type AIPluginSettings } from "../src/settings";
import type { MetadataCache, Vault } from "obsidian";
import { TFile } from "./obsidian-stub";

function makeVault(notes: Record<string, string>) {
	const files = new Map<string, TFile>();
	const contents = new Map<string, string>();
	for (const [path, content] of Object.entries(notes)) {
		const file = new TFile({ path, stat: { ctime: 1000, mtime: 1000 } });
		files.set(path, file);
		contents.set(path, content);
	}
	const vault = {
		configDir: ".obsidian",
		getAbstractFileByPath: (path: string) => files.get(path) ?? null,
		getFiles: () => [...files.values()],
		cachedRead: async (file: TFile) => contents.get(file.path) ?? "",
		create: async (path: string, content: string) => {
			const file = new TFile({ path, extension: "json", stat: { ctime: 1000, mtime: 1000 } });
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

describe("索引特征与存储", () => {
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

	it("一篇笔记对应一个 JSON 索引，可读取、更新、删除并清理失效索引", async () => {
		const { vault, files, metadataCache } = makeVault({
			"日记/今天.md": "# 观点\n知识管理",
			"已删除.md": "旧内容",
		});
		const store = new IndexStore(vault, metadataCache, () => DEFAULT_SETTINGS);
		const note = files.get("日记/今天.md") as never;
		const entry = await store.buildEntry(note);
		expect(store.getIndexPath("日记/今天.md")).toBe(".obsidian/plugins/ai-note-insights/index/日记/今天.md.json");
		await store.save(entry);
		expect(await store.read("日记/今天.md")).toMatchObject({ path: "日记/今天.md", title: "今天" });
		expect(store.isFresh(entry, note)).toBe(true);

		// 模拟另一台设备删除原笔记，仅留索引文件
		files.delete("已删除.md");
		files.set(store.getIndexPath("已删除.md"), new TFile({ path: store.getIndexPath("已删除.md"), stat: { ctime: 1, mtime: 1 } }));
		const { entries, staleIndexPaths } = await store.list();
		expect(entries.map((item) => item.path)).toEqual(["日记/今天.md"]);
		expect(staleIndexPaths).toEqual([store.getIndexPath("已删除.md")]);
		await store.prune(staleIndexPaths);
		expect(files.has(store.getIndexPath("已删除.md"))).toBe(false);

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

	it("索引条目可直接转换为分析上下文与向量输入", async () => {
		const { vault, files, metadataCache } = makeVault({ "a.md": "# 标题\n正文内容" });
		const store = new IndexStore(vault, metadataCache, () => DEFAULT_SETTINGS);
		const entry: IndexEntry = await store.buildEntry(files.get("a.md") as never);
		entry.embedding = [100, 200];
		expect(entryToContext(entry, 1200)).toMatchObject({ path: "a.md", content: "# 标题\n正文内容", mtime: 1000 });
		expect(embeddingText(entry)).toContain("标题");
	});
});
