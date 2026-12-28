export interface NoteContext {
	path: string;
	title: string;
	/** YYYY-MM-DD 格式的创建日期；无法获取时为空字符串 */
	created: string;
	/** 毫秒时间戳，用于按时间排序 */
	createdTs: number;
	/** 截断后的笔记正文 */
	content: string;
	/** 文件修改时间，用于细粒度缓存校验 */
	mtime?: number;
}

export interface RelatedNoteInsight {
	path: string;
	/** AI 提炼的该笔记核心思想 */
	coreIdea: string;
	/** 与当前笔记在思想/主题上的关联说明 */
	relation: string;
	/** 语义相关度 0-100 */
	score: number;
}

export interface EarlierView {
	path: string;
	created: string;
	view: string;
}

export interface ViewpointChange {
	from: string;
	to: string;
	shift: string;
}

export interface ViewpointPoint {
	path: string;
	/** YYYY-MM-DD，未知时为空字符串 */
	created: string;
	/** 一句话概括该时间点的核心观点 */
	view: string;
	isCurrent?: boolean;
}

export interface EvolutionInsight {
	/** 按时间从新到旧排列的观点时间轴（首条为当前笔记） */
	timeline: ViewpointPoint[];
	earlierViews: EarlierView[];
	changes: ViewpointChange[];
	conclusion: string;
}

export interface AnalysisResult {
	related: RelatedNoteInsight[];
	summary: string;
	evolution: EvolutionInsight | null;
	analyzedAt: number;
}

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}
