import { describe, expect, it } from "vitest";
import {
	buildEvolutionPrompt,
	buildOverviewPrompt,
	buildRelatedNotesPrompt,
} from "../src/prompts";
import type { NoteContext } from "../src/types";

function note(path: string, created: string, createdTs: number, content: string): NoteContext {
	return { path, title: path, created, createdTs, content };
}

describe("提示词构建", () => {
	const current = note("当前.md", "2025-01-01", 2000, "当前的核心观点：知识应当服务于长期思考");
	const early = note("早期.md", "2023-01-01", 1000, "早期观点：知识主要用于检索");
	const middle = note("中期.md", "2024-01-01", 1500, "中期观点：知识用于连接与整理");

	it("相关笔记提示词强调核心思想并要求 JSON 与路径原样", () => {
		const messages = buildRelatedNotesPrompt(current, [early, middle], 5);
		expect(messages[0].content).toContain("核心思想");
		expect(messages[0].content).toContain("合法 JSON");
		expect(messages[1].content).toContain("当前的核心观点");
		expect(messages[1].content).toContain("早期.md");
		expect(messages[1].content).toContain("至多 5 篇");
	});

	it("合并提示词同时要求一句话总结与相关笔记，并包含当前笔记正文", () => {
		const messages = buildOverviewPrompt(current, [early, middle], 5);
		expect(messages[1].content).toContain("知识应当服务于长期思考");
		expect(messages[0].content).toContain("一句话总结");
		expect(messages[0].content).toContain('"related"');
		expect(messages[1].content).toContain("至多 5 篇");
	});

	it("观点变迁提示词按创建时间升序排列相关笔记", () => {
		const messages = buildEvolutionPrompt(current, [middle, early]);
		const userContent = messages[1].content;
		expect(userContent.indexOf("早期.md")).toBeLessThan(userContent.indexOf("中期.md"));
		expect(userContent.indexOf("中期.md")).toBeLessThan(userContent.indexOf("当前.md"));
		expect(userContent).toContain("2023-01-01");
		expect(messages[0].content).toContain("timeline");
		expect(messages[0].content).toContain("第一条为当前笔记");
		expect(messages[0].content).toContain("changes");
	});
});
