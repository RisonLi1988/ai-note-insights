export interface AIPluginSettings {
	/** OpenAI 兼容的 API 根地址，例如 https://api.openai.com/v1 或 http://localhost:11434/v1 */
	baseUrl: string;
	/** API Key；本地模型如 Ollama 可留空 */
	apiKey: string;
	/** 模型名称 */
	model: string;
	temperature: number;
	maxTokens: number;
	/** 单次请求超时（毫秒） */
	timeoutMs: number;
	/** 打开笔记时是否自动发起 AI 分析（消耗 token） */
	autoAnalyze: boolean;
	/** 最多纳入候选对比的笔记数量 */
	maxCandidateNotes: number;
	/** 每篇笔记送入模型的最大字符数 */
	maxCharsPerNote: number;
	/** 最多返回的语义相关笔记数量 */
	maxRelatedNotes: number;
	/** 排除的文件夹路径 */
	excludeFolders: string[];
}

export const DEFAULT_SETTINGS: AIPluginSettings = {
	baseUrl: "https://api.openai.com/v1",
	apiKey: "",
	model: "gpt-4o-mini",
	temperature: 0.2,
	maxTokens: 4096,
	timeoutMs: 60000,
	autoAnalyze: false,
	maxCandidateNotes: 12,
	maxCharsPerNote: 1200,
	maxRelatedNotes: 8,
	excludeFolders: [],
};
