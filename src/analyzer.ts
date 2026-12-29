import { extractJson } from "./ai-client";
import { buildEvolutionPrompt, buildOverviewPrompt } from "./prompts";
import type {
	AnalysisResult,
	ChatMessage,
	EvolutionInsight,
	NoteContext,
	RelatedNoteInsight,
	ViewpointPoint,
} from "./types";

export type ChatFn = (messages: ChatMessage[]) => Promise<string>;
export type ProgressStage = "overview" | "evolution";

function toText(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

export function parseRelatedInsights(
	text: string,
	candidates: NoteContext[],
	maxRelated: number
): RelatedNoteInsight[] {
	let parsed: { related?: unknown } | null = null;
	try {
		parsed = extractJson<{ related?: unknown }>(text);
	} catch {
		return [];
	}
	const byPath = new Map(candidates.map((note) => [note.path, note]));
	if (!parsed || !Array.isArray(parsed.related)) return [];

	const seen = new Set<string>();
	const results: RelatedNoteInsight[] = [];
	for (const raw of parsed.related) {
		if (!raw || typeof raw !== "object") continue;
		const item = raw as Record<string, unknown>;
		const path = toText(item.path);
		if (!byPath.has(path) || seen.has(path)) continue;
		const rawScore = typeof item.score === "number" ? item.score : 0;
		const score = Math.round(Math.min(100, Math.max(0, rawScore)));
		seen.add(path);
		results.push({
			path,
			coreIdea: toText(item.coreIdea),
			relation: toText(item.relation),
			score,
		});
	}
	return results.sort((a, b) => b.score - a.score).slice(0, Math.max(0, maxRelated));
}

export function parseSummary(text: string): string {
	try {
		const parsed = extractJson<{ summary?: unknown }>(text);
		const summary = toText(parsed?.summary);
		if (summary) return summary;
	} catch {
		// 输出被 maxTokens 截断时，尝试从残片中抢救 summary 字段
		const match = text.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/);
		if (match) {
			try {
				return toText(JSON.parse(`"${match[1]}"`));
			} catch {
				return toText(match[1]);
			}
		}
	}
	const firstLine = text
		.split("\n")
		.map((line) => line.trim())
		.find((line) => Boolean(line) && !/^```/i.test(line)) ?? "";
	return firstLine.replace(/^["'「「]|["'」」]$/g, "").slice(0, 200);
}

function normalizeDate(value: unknown): string {
	if (typeof value !== "string") return "";
	const trimmed = value.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	const ts = Date.parse(trimmed);
	return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : "";
}

function dateTimestamp(date: string): number {
	const ts = Date.parse(date);
	return Number.isFinite(ts) ? ts : 0;
}

/** 解析观点变迁并生成按时间从新到旧排列的时间轴 */
export function parseEvolution(text: string, current?: NoteContext): EvolutionInsight {
	const parsed = extractJson<{
		timeline?: unknown;
		earlierViews?: unknown;
		changes?: unknown;
		conclusion?: unknown;
	}>(text);
	const rawPoints = Array.isArray(parsed?.timeline)
		? parsed.timeline
		: Array.isArray(parsed?.earlierViews)
			? parsed.earlierViews
			: [];
	const seen = new Set<string>();
	const timeline: ViewpointPoint[] = [];
	for (const raw of rawPoints) {
		if (!raw || typeof raw !== "object") continue;
		const item = raw as Record<string, unknown>;
		const path = toText(item.path);
		const view = toText(item.view);
		if (!path && !view) continue;
		if (path && seen.has(path)) continue;
		if (path) seen.add(path);
		timeline.push({
			path,
			created: normalizeDate(item.created),
			view,
			isCurrent: item.isCurrent === true || (current ? path === current.path : false),
		});
	}
	if (current && !timeline.some((point) => point.isCurrent)) {
		timeline.push({
			path: current.path,
			created: current.created,
			view: "",
			isCurrent: true,
		});
	}
	timeline.sort(
		(a, b) =>
			dateTimestamp(b.created) - dateTimestamp(a.created) ||
			Number(Boolean(b.isCurrent)) - Number(Boolean(a.isCurrent))
	);
	const earlierViews = timeline
		.filter((point) => !point.isCurrent)
		.map((point) => ({ path: point.path, created: point.created, view: point.view }));
	const changes = Array.isArray(parsed?.changes)
		? parsed.changes.flatMap((raw) => {
				if (!raw || typeof raw !== "object") return [];
				const item = raw as Record<string, unknown>;
				const shift = toText(item.shift);
				if (!shift) return [];
				return [{ from: toText(item.from), to: toText(item.to), shift }];
			})
		: [];
	return {
		timeline,
		earlierViews,
		changes,
		conclusion: toText(parsed?.conclusion),
	};
}

/** 两阶段分析：一句话总结 + 语义相关笔记（一次请求） -> 基于相关笔记时间的观点变迁 */
export async function analyzeNote(
	current: NoteContext,
	candidates: NoteContext[],
	chat: ChatFn,
	maxRelated: number,
	onProgress?: (stage: ProgressStage) => void
): Promise<AnalysisResult> {
	onProgress?.("overview");
	const overviewRaw = await chat(buildOverviewPrompt(current, candidates, maxRelated));
	const summary = parseSummary(overviewRaw);
	const related = parseRelatedInsights(overviewRaw, candidates, maxRelated);

	let evolution: EvolutionInsight | null = null;
	const byPath = new Map(candidates.map((note) => [note.path, note]));
	const relatedContexts = related
		.map((item) => byPath.get(item.path))
		.filter((note): note is NoteContext => Boolean(note));
	if (relatedContexts.length > 0) {
		onProgress?.("evolution");
		const evolutionRaw = await chat(
			buildEvolutionPrompt(current, relatedContexts)
		);
		evolution = parseEvolution(evolutionRaw, current);
		const currentPoint = evolution.timeline.find((point) => point.isCurrent);
		if (currentPoint && !currentPoint.view) currentPoint.view = summary;
	}

	return { related, summary, evolution, analyzedAt: Date.now() };
}
