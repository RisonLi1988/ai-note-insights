import type { ChatMessage } from "./types";

export interface AIClientConfig {
	baseUrl: string;
	apiKey: string;
	model: string;
	temperature: number;
	maxTokens: number;
	timeoutMs: number;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** 必须以方法形式调用 fetch，避免 Electron 中丢失 window 绑定导致 Illegal invocation */
export const boundFetch: FetchLike = (input, init) => globalThis.fetch(input, init);

export class AIRequestError extends Error {
	constructor(message: string, readonly status?: number) {
		super(message);
		this.name = "AIRequestError";
	}
}

/** 兼容 OpenAI Chat Completions 的端点地址 */
export function buildChatEndpoint(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(trimmed)) {
		throw new AIRequestError("API 地址必须以 http:// 或 https:// 开头");
	}
	if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
	return `${trimmed}/chat/completions`;
}

/** 从模型输出中提取 JSON，兼容代码块包裹与前后说明文字 */
export function extractJson<T>(text: string): T {
	const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidates: string[] = [];
	if (fenced) candidates.push(fenced[1].trim());
	candidates.push(text.trim());
	const firstBrace = text.indexOf("{");
	const lastBrace = text.lastIndexOf("}");
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		candidates.push(text.slice(firstBrace, lastBrace + 1));
	}
	for (const candidate of candidates) {
		if (!candidate) continue;
		const cleaned = candidate.replace(/,\s*([}\]])/g, "$1");
		try {
			return JSON.parse(cleaned) as T;
		} catch {
			// 尝试下一种候选形式
		}
	}
	throw new AIRequestError("AI 输出不是有效的 JSON");
}

interface ChatCompletionResponse {
	choices?: Array<{ message?: { content?: string | null } }>;
	error?: { message?: string };
}

export class AIClient {
	constructor(
		private readonly config: AIClientConfig,
		private readonly fetchImpl: FetchLike = boundFetch
	) {}

	async chat(messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
		const endpoint = buildChatEndpoint(this.config.baseUrl);
		const headers: Record<string, string> = { "Content-Type": "application/json" };
		const apiKey = this.config.apiKey.trim();
		if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

		const controller = new AbortController();
		const timer = setTimeout(
			() => controller.abort(),
			Math.max(1000, this.config.timeoutMs)
		);
		const onExternalAbort = (): void => controller.abort();
		if (signal) {
			if (signal.aborted) controller.abort();
			else signal.addEventListener("abort", onExternalAbort, { once: true });
		}

		try {
			const response = await this.fetchImpl(endpoint, {
				method: "POST",
				headers,
				body: JSON.stringify({
					model: this.config.model,
					messages,
					temperature: this.config.temperature,
					max_tokens: this.config.maxTokens,
				}),
				signal: controller.signal,
			});

			if (!response.ok) {
				const detail = await response.text().catch(() => "");
				throw new AIRequestError(
					`AI 请求失败（HTTP ${response.status}）${detail ? `: ${detail.slice(0, 300)}` : ""}`,
					response.status
				);
			}

			const data = (await response.json()) as ChatCompletionResponse;
			const content = data.choices?.[0]?.message?.content;
			if (typeof content !== "string" || !content.trim()) {
				throw new AIRequestError(
					data.error?.message ? `AI 返回错误：${data.error.message}` : "AI 返回内容为空"
				);
			}
			return content;
		} catch (error) {
			if (error instanceof AIRequestError) throw error;
			if (controller.signal.aborted) {
				throw new AIRequestError("AI 请求超时或已取消");
			}
			throw new AIRequestError(
				`无法连接 AI 服务：${error instanceof Error ? error.message : String(error)}`
			);
		} finally {
			clearTimeout(timer);
			if (signal) signal.removeEventListener("abort", onExternalAbort);
		}
	}
}
