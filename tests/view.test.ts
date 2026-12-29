import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type AIPluginSettings } from "../src/settings";
import { AIInsightsView } from "../src/view";
import type AINoteInsightsPlugin from "../src/main";
import { FakeElement, toggleCreations } from "./obsidian-stub";

function makeView(autoAnalyze: boolean) {
	const settings: AIPluginSettings = { ...DEFAULT_SETTINGS, autoAnalyze };
	const plugin = {
		settings,
		getCachedResult: () => null,
		isConfigured: () => true,
		analyzeActive: vi.fn(),
	} as unknown as AINoteInsightsPlugin;
	const app = { workspace: { getActiveFile: () => ({ path: "笔记.md" }) } };
	const view = new AIInsightsView({ app } as never, plugin);
	return { view, plugin, root: view.contentEl as unknown as FakeElement };
}

describe("侧边栏视图", () => {
	beforeEach(() => {
		toggleCreations.count = 0;
	});

	it("不渲染自动分析开关，只保留分析按钮与复制按钮", async () => {
		const { view, root } = makeView(false);
		await view.onOpen();

		const elements = root.all();
		expect(toggleCreations.count).toBe(0);
		expect(elements.some((el) => el.classes.has("ai-insights-auto"))).toBe(false);
		expect(elements.some((el) => el.textContent === "自动")).toBe(false);
		expect(elements.some((el) => el.textContent === "分析")).toBe(true);
	});

	it("仍按设置页的 autoAnalyze 决定是否自动分析", async () => {
		const { view, plugin } = makeView(true);
		const runAnalysis = vi.spyOn(view, "runAnalysis").mockResolvedValue(undefined);
		await view.onOpen();
		expect(runAnalysis).toHaveBeenCalledTimes(1);

		plugin.settings.autoAnalyze = false;
		await view.update();
		expect(runAnalysis).toHaveBeenCalledTimes(1);

		plugin.settings.autoAnalyze = true;
		await view.update();
		expect(runAnalysis).toHaveBeenCalledTimes(2);
	});

	it("分析异常时展示可见的错误提示而非空白红条", async () => {
		const { view, plugin, root } = makeView(false);
		vi.spyOn(console, "error").mockImplementation(() => {});
		plugin.analyzeActive = vi.fn(async () => {
			throw new Error("");
		});
		await view.onOpen();
		await view.runAnalysis();
		expect(root.all().some((el) => el.textContent?.includes("分析失败：未知错误"))).toBe(true);
	});
});
