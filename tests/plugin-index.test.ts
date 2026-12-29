import { afterEach, describe, expect, it, vi } from "vitest";
import AINoteInsightsPlugin from "../src/main";
import { DEFAULT_INDEX_PATH } from "../src/index-store";
import { TFile } from "./obsidian-stub";

function makeApp() {
	const files = new Map<string, TFile>();
	const contents = new Map<string, string>();
	const events = new Map<string, Array<(...args: unknown[]) => void>>();
	const vault = {
		configDir: ".obsidian",
		on: (name: string, handler: (...args: unknown[]) => void) => {
			const list = events.get(name) ?? [];
			list.push(handler);
			events.set(name, list);
			return { name, handler };
		},
		getAbstractFileByPath: (path: string) => files.get(path) ?? null,
		getFiles: () => [...files.values()],
		getMarkdownFiles: () => [...files.values()].filter((file) => file.extension === "md"),
		cachedRead: async (file: TFile) => contents.get(file.path) ?? "",
		create: async (path: string, content: string) => {
			const file = new TFile({ path, extension: "md", stat: { ctime: 1000, mtime: 1000 } });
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
	};
	const workspace = {
		on: () => ({}),
		onLayoutReady: () => {},
		getLeavesOfType: () => [],
		getActiveFile: () => null,
		detachLeavesOfType: () => {},
	};
	const metadataCache = { on: () => ({}), getFileCache: () => null };
	return { app: { vault, workspace, metadataCache }, files, contents, events };
}

describe("笔记变更自动维护单文件 Markdown 索引", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("新建/修改/删除笔记时同步更新索引且不把索引文件自身当成笔记", async () => {
		vi.useFakeTimers();
		const { app, files, contents, events } = makeApp();
		const note = new TFile({ path: "新笔记.md", stat: { ctime: 1000, mtime: 1000 } });
		files.set(note.path, note);
		contents.set(note.path, "# 核心观点\n知识管理");

		const plugin = new AINoteInsightsPlugin(app as never, {} as never);
		await plugin.onload();

		events.get("create")![0](note);
		await vi.advanceTimersByTimeAsync(1600);
		expect(files.has(DEFAULT_INDEX_PATH)).toBe(true);
		expect(contents.get(DEFAULT_INDEX_PATH)).toContain("## 路径: 新笔记.md");
		expect(contents.get(DEFAULT_INDEX_PATH)).toContain("核心观点");

		// 索引文件自身变化不应生成条目
		events.get("modify")![0](files.get(DEFAULT_INDEX_PATH));
		await vi.advanceTimersByTimeAsync(1600);
		expect(contents.get(DEFAULT_INDEX_PATH)?.match(/## 路径: /g)).toHaveLength(1);

		note.stat.mtime = 2000;
		contents.set(note.path, "# 修订后的观点");
		events.get("modify")![0](note);
		await vi.advanceTimersByTimeAsync(1600);
		expect(contents.get(DEFAULT_INDEX_PATH)).toContain("修订后的观点");

		files.delete(note.path);
		events.get("delete")![0](note);
		await vi.advanceTimersByTimeAsync(10);
		expect(contents.get(DEFAULT_INDEX_PATH)).not.toContain("## 路径: 新笔记.md");

		await plugin.onunload();
	});
});
