import { describe, expect, it } from "vitest";
import { rankIndexedEntries, rankNotes, termFrequency, tokenize } from "../src/ranking";
import type { RankableNote } from "../src/ranking";
import type { IndexEntry } from "../src/index-store";

function note(path: string, createdTs: number, content: string): RankableNote {
	return { path, title: path.replace(/\.md$/, ""), createdTs, content };
}

describe("本地粗排", () => {
	it("中英混排分词产生英文词与中文二元组", () => {
		expect(tokenize("Obsidian 知识管理：AI 笔记洞察")).toContain("obsidian");
		expect(tokenize("Obsidian 知识管理：AI 笔记洞察")).toContain("知识");
		expect(tokenize("Obsidian 知识管理：AI 笔记洞察")).toContain("识管");
		expect(termFrequency("知识 知识").get("知识")).toBe(2);
	});

	it("按词汇重合度优先选出与当前笔记相关的候选", () => {
		const current = note("当前.md", 5000, "知识管理与长期思考的方法");
		const notes = [
			note("无关1.md", 1000, "烘焙面包与酵母发酵技巧"),
			note("无关2.md", 2000, "旅行攻略与酒店推荐"),
			note("相关.md", 3000, "知识管理如何服务于长期思考"),
			note("弱相关.md", 4000, "关于笔记整理的一些经验"),
		];
		const ranked = rankNotes(current, notes, 2);
		expect(ranked[0].path).toBe("相关.md");
		expect(ranked).toHaveLength(2);
	});

	it("为早期笔记保留时间分层名额，避免只返回近期笔记", () => {
		const current = note("当前.md", 5000, "知识管理");
		const notes = [
			note("早期.md", 1000, "完全不同的旧话题：园艺与植物"),
			note("中期.md", 2000, "园艺与植物养护"),
			note("近期1.md", 3000, "知识管理实践"),
			note("近期2.md", 4000, "知识管理与思考"),
		];
		const ranked = rankNotes(current, notes, 3);
		expect(ranked.some((item) => item.path === "早期.md")).toBe(true);
		expect(ranked.some((item) => item.path === "近期1.md" || item.path === "近期2.md")).toBe(true);
	});

	it("空列表或上限为零时安全返回空数组", () => {
		const current = note("当前.md", 1000, "内容");
		expect(rankNotes(current, [], 5)).toEqual([]);
		expect(rankNotes(current, [note("其他.md", 1000, "内容")], 0)).toEqual([]);
	});
});

describe("索引混合检索", () => {
	function entry(path: string, createdTs: number, snippet: string, overrides: Partial<IndexEntry> = {}): IndexEntry {
		return {
			path,
			title: path.replace(/\.md$/, ""),
			created: new Date(createdTs).toISOString().slice(0, 10),
			createdTs,
			mtime: createdTs,
			tags: [],
			links: [],
			headings: [],
			snippet,
			indexSignature: "none::1200",
			...overrides,
		};
	}

	it("语义相似且标签一致的笔记即使措辞不同也能排到前面", () => {
		const current = entry("当前.md", 5000, "如何建立长期知识体系", {
			tags: ["知识管理"],
			embedding: [100, 0, 0],
		});
		const entries = [
			entry("无关.md", 1000, "制作咖啡与冲煮水温", { embedding: [0, 100, 0] }),
			entry("语义相关.md", 2000, "让信息沉淀为可复用的思考框架", {
				tags: ["知识管理"],
				embedding: [98, 10, 0],
			}),
			entry("字面重合.md", 3000, "长期知识体系清单", { embedding: [10, 90, 0] }),
		];
		const ranked = rankIndexedEntries(current, entries, 2);
		expect(ranked[0].path).toBe("语义相关.md");
		expect(ranked).toHaveLength(2);
	});
});
