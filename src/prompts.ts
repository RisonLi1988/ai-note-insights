import type { ChatMessage, NoteContext } from "./types";

function formatNote(note: NoteContext): string {
	return [
		`路径: ${note.path}`,
		`创建日期: ${note.created || "未知"}`,
		"内容:",
		note.content || "（空）",
	].join("\n");
}

function formatCandidates(notes: NoteContext[]): string {
	return notes
		.map((note, index) => `--- 候选 ${index + 1} ---\n${formatNote(note)}`)
		.join("\n\n");
}

export function buildRelatedNotesPrompt(
	current: NoteContext,
	candidates: NoteContext[],
	maxRelated: number
): ChatMessage[] {
	return [
		{
			role: "system",
			content: [
				"你是知识库语义分析助手。请通过比较笔记所表达的核心思想、论点与主题来判断相关性，而不是仅凭标题相似、标签或双链。",
				'只输出合法 JSON，格式为：{"related":[{"path":"候选路径","coreIdea":"该笔记的核心思想","relation":"与当前笔记的思想关联","score":0-100}]}。',
				"path 必须原样取自候选列表，不得编造；score 表示语义相关度；不要输出 JSON 之外的文字。",
			].join("\n"),
		},
		{
			role: "user",
			content: [
				"当前笔记：",
				formatNote(current),
				"",
				"知识库候选笔记：",
				formatCandidates(candidates),
				"",
				`请选出与当前笔记核心思想最相关的至多 ${maxRelated} 篇笔记，按 score 从高到低排列；没有真正相关的笔记时返回 {"related":[]}。`,
			].join("\n"),
		},
	];
}

/** 将一句话总结与语义相关笔记合并为一次请求，避免重复发送当前笔记 */
export function buildOverviewPrompt(
	current: NoteContext,
	candidates: NoteContext[],
	maxRelated: number
): ChatMessage[] {
	return [
		{
			role: "system",
			content: [
				"你是知识库语义分析助手。请用一句简洁、准确的话概括当前笔记最主要的主张或结论，并通过比较核心思想、论点与主题（而非仅凭标题、标签或双链）找出最相关的笔记。",
				'只输出合法 JSON：{"summary":"一句话总结","related":[{"path":"候选路径","coreIdea":"该笔记的核心思想","relation":"与当前笔记的思想关联","score":0-100}]}。',
				"path 必须原样取自候选列表，不得编造；score 表示语义相关度；不要输出 JSON 之外的文字。",
			].join("\n"),
		},
		{
			role: "user",
			content: [
				"当前笔记：",
				formatNote(current),
				"",
				"知识库候选笔记：",
				formatCandidates(candidates),
				"",
				`请先用一句话总结当前笔记，再选出与当前笔记核心思想最相关的至多 ${maxRelated} 篇笔记，按 score 从高到低排列；没有真正相关的笔记时 related 返回 []。`,
			].join("\n"),
		},
	];
}

export function buildEvolutionPrompt(
	current: NoteContext,
	relatedNotes: NoteContext[]
): ChatMessage[] {
	const chronological = [...relatedNotes].sort((a, b) => a.createdTs - b.createdTs);
	return [
		{
			role: "system",
			content: [
				"你是思想脉络分析助手。请根据笔记的创建时间与内容，分析不同笔记核心观点的变迁：",
				"1. 为时间轴上的每个时间点用一句话概括该笔记当时表达的核心观点；",
				"2. 当前笔记是否延续、修正、补充或推翻了早期观点；",
				"3. 观念具体发生了怎样的变化，并点明时间跨度。",
				'只输出合法 JSON：{"timeline":[{"path":"路径","created":"YYYY-MM-DD","view":"一句话观点","isCurrent":false}],"changes":[{"from":"早期观点或笔记","to":"当前笔记观点","shift":"如何变化"}],"conclusion":"总体变迁结论"}。',
				"timeline 必须按创建时间从新到旧排列，第一条为当前笔记并标记 isCurrent: true，其后为较早的相关笔记；created 使用 YYYY-MM-DD；view 必须是一句话观点。",
				"path 必须原样取自给定笔记，不得编造；不要输出 JSON 之外的文字。",
			].join("\n"),
		},
		{
			role: "user",
			content: [
				"相关历史笔记（按创建时间升序）：",
				formatCandidates(chronological),
				"",
				"当前笔记（最新）：",
				formatNote(current),
				"",
				"请分析从早期相关笔记到当前笔记的核心观点变迁。",
			].join("\n"),
		},
	];
}
