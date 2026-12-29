import { describe, expect, it, vi } from "vitest";
import {
	analyzeNote,
	parseEvolution,
	parseRelatedInsights,
	parseSummary,
	type ProgressStage,
} from "../src/analyzer";
import type { ChatMessage, NoteContext } from "../src/types";

function note(path: string, createdTs: number, content: string): NoteContext {
	return {
		path,
		title: path,
		created: new Date(createdTs).toISOString().slice(0, 10),
		createdTs,
		content,
	};
}

const current = note("当前.md", Date.parse("2025-01-01"), "现在的观点：知识是思考的工具");
const early = note("早期.md", Date.parse("2023-01-01"), "早期的观点：知识是资料库");
const middle = note("中期.md", Date.parse("2024-01-01"), "中期的观点：知识是连接网络");

describe("解析 AI 输出", () => {
	it("过滤虚构路径与重复项，裁剪分数并排序", () => {
		const raw = '```json\n{"related":[' +
			'{"path":"早期.md","coreIdea":"资料库","relation":"主题延续","score":78},' +
			'{"path":"虚构.md","coreIdea":"不存在","score":99},' +
			'{"path":"早期.md","coreIdea":"重复","score":88},' +
			'{"path":"中期.md","coreIdea":"连接网络","score":150}' +
			']}\n```';
		const result = parseRelatedInsights(raw, [early, middle], 2);
		expect(result).toEqual([
			{ path: "中期.md", coreIdea: "连接网络", relation: "", score: 100 },
			{ path: "早期.md", coreIdea: "资料库", relation: "主题延续", score: 78 },
		]);
	});

	it("总结支持 JSON 与纯文本降级，并跳过代码块标记", () => {
		expect(parseSummary('{"summary":"知识服务于长期思考"}')).toBe("知识服务于长期思考");
		expect(parseSummary("知识服务于长期思考。")).toBe("知识服务于长期思考。");
		expect(parseSummary("```json\n不是合法 JSON")).toBe("不是合法 JSON");
		expect(parseSummary('{"summary":"核心思想","related":[{"path":"截断')).toBe("核心思想");
	});

	it("模型输出非 JSON 时相关笔记解析安全降级为空数组", () => {
		expect(parseRelatedInsights("模型只返回了纯文本说明", [early], 5)).toEqual([]);
		expect(parseRelatedInsights('{"summary":"只有总结"}', [early], 5)).toEqual([]);
	});

	it("观点变迁解析结构化字段，并将时间轴按从新到旧排序且补齐当前笔记", () => {
		const result = parseEvolution(
			'{"timeline":[' +
			'{"path":"早期.md","created":"2023-01-01","view":"资料库"},' +
			'{"path":"当前.md","created":"2025-01-01","view":"思考工具","isCurrent":true}' +
			'],"changes":[{"from":"资料库","to":"思考工具","shift":"从存储转向使用"}],' +
			'"conclusion":"观点逐步转向主动思考"}',
			current
		);
		expect(result.timeline.map((point) => [point.path, point.created])).toEqual([
			["当前.md", "2025-01-01"],
			["早期.md", "2023-01-01"],
		]);
		expect(result.timeline[0].isCurrent).toBe(true);
		expect(result.earlierViews).toHaveLength(1);
		expect(result.changes[0].shift).toBe("从存储转向使用");
		expect(result.conclusion).toBe("观点逐步转向主动思考");
	});

	it("旧版 earlierViews 输出也能降级为时间轴", () => {
		const result = parseEvolution(
			'{"earlierViews":[{"path":"早期.md","created":"2023-01-01","view":"资料库"}]}',
			current
		);
		expect(result.timeline.map((point) => point.path)).toEqual(["当前.md", "早期.md"]);
	});
});

describe("analyzeNote 流水线", () => {
	it("合并总结与相关笔记为一次请求，再按相关结果执行观点变迁", async () => {
		const calls: ChatMessage[][] = [];
		const stages: ProgressStage[] = [];
		const responses = [
			'{"summary":"知识应从存储走向思考","related":[{"path":"早期.md","coreIdea":"资料库","relation":"同为知识观","score":90}]}',
			'{"timeline":[{"path":"早期.md","created":"2023-01-01","view":"资料库"}],"changes":[{"from":"资料库","to":"思考工具","shift":"强调使用"}],"conclusion":"由静态存储转向动态思考"}',
		];
		const chat = vi.fn(async (messages: ChatMessage[]) => {
			calls.push(messages);
			return responses[calls.length - 1];
		});

		const result = await analyzeNote(current, [early, middle], chat, 5, (stage) => stages.push(stage));

		expect(calls).toHaveLength(2);
		expect(stages).toEqual(["overview", "evolution"]);
		expect(calls[0][0].content).toContain('"summary"');
		expect(calls[0][1].content).toContain("早期.md");
		expect(calls[0][1].content).toContain("中期.md");
		expect(result.related).toHaveLength(1);
		expect(result.summary).toBe("知识应从存储走向思考");
		expect(result.evolution?.conclusion).toBe("由静态存储转向动态思考");
		expect(result.evolution?.timeline.map((point) => [point.path, point.view])).toEqual([
			["当前.md", "知识应从存储走向思考"],
			["早期.md", "资料库"],
		]);
		expect(calls[1][1].content).toContain("早期.md");
		expect(calls[1][1].content).not.toContain("中期.md");
	});

	it("没有候选笔记时只发一次总结请求，不调用观点变迁", async () => {
		const chat = vi.fn(async () => '{"summary":"核心思想","related":[]}');
		const result = await analyzeNote(current, [], chat, 5);
		expect(chat).toHaveBeenCalledTimes(1);
		expect(result.related).toEqual([]);
		expect(result.summary).toBe("核心思想");
		expect(result.evolution).toBeNull();
	});
});
