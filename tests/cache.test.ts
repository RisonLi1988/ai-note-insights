import { describe, expect, it } from "vitest";
import AINoteInsightsPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { AnalysisResult } from "../src/types";
import { TFile } from "./obsidian-stub";

type CacheEntry = { key: string; result: AnalysisResult; candidateMtimes: Record<string, number> };
type TestPlugin = {
	settings: typeof DEFAULT_SETTINGS;
	app: never;
	cache: Map<string, CacheEntry>;
	buildCacheKey(file: TFile): string;
	getCachedResult(file: TFile): AnalysisResult | null;
};

function makePlugin(candidateMtimes: Record<string, number>) {
	const plugin = Object.create(AINoteInsightsPlugin.prototype) as unknown as TestPlugin;
	const current = new TFile({ path: "当前.md", stat: { ctime: 100, mtime: 100 } });
	const files = new Map<string, TFile>([
		["相关.md", new TFile({ path: "相关.md", stat: { ctime: 200, mtime: 200 } })],
		["无关.md", new TFile({ path: "无关.md", stat: { ctime: 300, mtime: 300 } })],
	]);
	plugin.settings = { ...DEFAULT_SETTINGS };
	plugin.app = {
		vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null },
	} as never;
	const result = { related: [], summary: "缓存结果", evolution: null, analyzedAt: 1 };
	plugin.cache = new Map([
		["当前.md", { key: plugin.buildCacheKey(current), result, candidateMtimes }],
	]);
	return { plugin, current, files, result };
}

describe("细粒度缓存", () => {
	it("无关笔记修改时仍命中缓存", () => {
		const { plugin, current, files, result } = makePlugin({ "相关.md": 200 });
		files.set("无关.md", new TFile({ path: "无关.md", stat: { ctime: 999, mtime: 999 } }));
		expect(plugin.getCachedResult(current)).toBe(result);
	});

	it("候选笔记修改或删除时缓存失效", () => {
		const { plugin, current, files } = makePlugin({ "相关.md": 200 });
		files.set("相关.md", new TFile({ path: "相关.md", stat: { ctime: 201, mtime: 201 } }));
		expect(plugin.getCachedResult(current)).toBeNull();

		files.delete("相关.md");
		expect(plugin.getCachedResult(current)).toBeNull();
	});

	it("当前笔记或模型配置变化时缓存失效", () => {
		const { plugin, current, result } = makePlugin({ "相关.md": 200 });
		expect(plugin.getCachedResult(current)).toBe(result);

		plugin.settings.model = "other-model";
		expect(plugin.getCachedResult(current)).toBeNull();

		plugin.settings.model = DEFAULT_SETTINGS.model;
		current.stat.mtime = 101;
		expect(plugin.getCachedResult(current)).toBeNull();
	});
});
