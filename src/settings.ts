export const DEFAULT_INDEX_PATH = "AI 笔记洞察索引.md";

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
	/** Embeddings 接口根地址；留空则仅使用本地关键词索引 */
	embeddingBaseUrl: string;
	/** Embeddings 模型名称，如 nomic-embed-text、bge-m3、text-embedding-3-small */
	embeddingModel: string;
	/** Embeddings 专用 Key；留空时远程接口复用 apiKey，本地 Ollama 无需填写 */
	embeddingApiKey: string;
	/** 单文件 Markdown 索引在笔记库中的路径 */
	indexPath: string;
}

export const DEFAULT_SETTINGS: AIPluginSettings = {
	baseUrl: "https://api.openai.com/v1",
	apiKey: "",
	model: "gpt-4o-mini",
	temperature: 0.2,
	maxTokens: 4096,
	timeoutMs: 60000,
	autoAnalyze: false,
	maxCandidateNotes: 20,
	maxCharsPerNote: 1200,
	maxRelatedNotes: 8,
	excludeFolders: [],
	embeddingBaseUrl: "",
	embeddingModel: "nomic-embed-text",
	embeddingApiKey: "",
	indexPath: DEFAULT_INDEX_PATH,
};
