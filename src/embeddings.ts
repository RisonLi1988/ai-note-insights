import { AIRequestError, boundFetch, type FetchLike } from "./ai-client";
import type { AIPluginSettings } from "./settings";

export function isEmbeddingsEnabled(
	settings: Pick<AIPluginSettings, "embeddingBaseUrl" | "embeddingModel">
): boolean {
	return Boolean(settings.embeddingBaseUrl.trim() && settings.embeddingModel.trim());
}

export function buildEmbeddingsEndpoint(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(trimmed)) {
		throw new AIRequestError("Embeddings 地址必须以 http:// 或 https:// 开头");
	}
	if (/\/api\/embed$/i.test(trimmed) || /\/embeddings$/i.test(trimmed)) return trimmed;
	return `${trimmed}/embeddings`;
}

export function isLocalEndpoint(url: string): boolean {
	return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(url.trim());
}

export function resolveEmbeddingApiKey(settings: AIPluginSettings): string {
	const explicit = settings.embeddingApiKey.trim();
	if (explicit) return explicit;
	if (isLocalEndpoint(settings.embeddingBaseUrl)) return "";
	return settings.apiKey.trim();
}

/** 将 [-1, 1] 浮点向量量化为整数，减少跨设备同步的索引体积 */
export function quantizeEmbedding(vector: number[], scale = 1000): number[] {
	return vector.map((value) => Math.round((Number.isFinite(value) ? value : 0) * scale));
}

export function cosineSimilarity(a: number[], b: number[]): number {
	if (a.length !== b.length || a.length === 0) return 0;
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		dot += a[i] * b[i];
		normA += a[i] * a[i];
		normB += b[i] * b[i];
	}
	if (!normA || !normB) return 0;
	return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

interface EmbeddingsResponse {
	data?: Array<{ embedding?: number[] }>;
	embeddings?: number[][];
	error?: { message?: string };
}

export class EmbeddingClient {
	constructor(
		private readonly settings: AIPluginSettings,
		private readonly fetchImpl: FetchLike = boundFetch
	) {}

	async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
		if (texts.length === 0) return [];
		const endpoint = buildEmbeddingsEndpoint(this.settings.embeddingBaseUrl);
		const headers: Record<string, string> = { "Content-Type": "application/json" };
		const apiKey = resolveEmbeddingApiKey(this.settings);
		if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

		const controller = new AbortController();
		const timer = setTimeout(
			() => controller.abort(),
			Math.max(1000, this.settings.timeoutMs)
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
					model: this.settings.embeddingModel.trim(),
					input: texts,
				}),
				signal: controller.signal,
			});
			if (!response.ok) {
				const detail = await response.text().catch(() => "");
				throw new AIRequestError(
					`Embeddings 请求失败（HTTP ${response.status}）${detail ? `: ${detail.slice(0, 300)}` : ""}`,
					response.status
				);
			}
			const data = (await response.json()) as EmbeddingsResponse;
			let vectors: number[][] | undefined;
			if (Array.isArray(data.data)) {
				vectors = data.data
					.map((item) => item.embedding ?? [])
					.filter((vector) => Array.isArray(vector) && vector.length > 0);
			} else if (Array.isArray(data.embeddings)) {
				vectors = data.embeddings;
			}
			if (!vectors || vectors.length !== texts.length) {
				throw new AIRequestError(
					data.error?.message
						? `Embeddings 返回错误：${data.error.message}`
						: "Embeddings 返回向量数量不匹配"
				);
			}
			return vectors.map((vector) => quantizeEmbedding(vector));
		} catch (error) {
			if (error instanceof AIRequestError) throw error;
			if (controller.signal.aborted) {
				throw new AIRequestError("Embeddings 请求超时或已取消");
			}
			throw new AIRequestError(
				`无法连接 Embeddings 服务：${error instanceof Error ? error.message : String(error)}`
			);
		} finally {
			clearTimeout(timer);
			if (signal) signal.removeEventListener("abort", onExternalAbort);
		}
	}

	async embedOne(text: string, signal?: AbortSignal): Promise<number[]> {
		const [vector] = await this.embed([text], signal);
		return vector;
	}
}
