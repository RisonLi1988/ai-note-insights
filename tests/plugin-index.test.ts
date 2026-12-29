import { afterEach, describe, expect, it, vi } from "vitest";
import AINoteInsightsPlugin from "../src/main";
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

describe("笔记变更自动维护索引", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("新建/修改/删除笔记时增量更新或清理对应索引", async () => {
		vi.useFakeTimers();
		const { app, files, contents, events } = makeApp();
		const note = new TFile({ path: "新笔记.md", stat: { ctime: 1000, mtime: 1000 } });
		files.set(note.path, note);
		contents.set(note.path, "# 核心观点\n知识管理");

		const plugin = new AINoteInsightsPlugin(app as never, {} as never);
		await plugin.onload();
		const indexPath = ".obsidian/plugins/ai-note-insights/index/新笔记.md.json";

		events.get("create")![0](note);
		await vi.advanceTimersByTimeAsync(1600);
		expect(files.has(indexPath)).toBe(true);
		expect(contents.get(indexPath)).toContain("核心观点");

		note.stat.mtime = 2000;
		contents.set(note.path, "# 修订后的观点");
		events.get("modify")![0](note);
		await vi.advanceTimersByTimeAsync(1600);
		expect(contents.get(indexPath)).toContain("修订后的观点");

		files.delete(note.path);
		events.get("delete")![0](note);
		await vi.advanceTimersByTimeAsync(10);
		expect(files.has(indexPath)).toBe(false);

		await plugin.onunload();
	});
});
