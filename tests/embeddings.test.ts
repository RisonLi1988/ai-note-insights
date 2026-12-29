import { describe, expect, it, vi } from "vitest";
import {
	buildEmbeddingsEndpoint,
	cosineSimilarity,
	EmbeddingClient,
	isEmbeddingsEnabled,
	isLocalEndpoint,
	quantizeEmbedding,
	resolveEmbeddingApiKey,
} from "../src/embeddings";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("Embeddings 工具", () => {
	it("正确拼接兼容接口并识别本地地址", () => {
		expect(buildEmbeddingsEndpoint("http://localhost:11434/v1/")).toBe("http://localhost:11434/v1/embeddings");
		expect(buildEmbeddingsEndpoint("https://api.openai.com/v1/embeddings")).toBe("https://api.openai.com/v1/embeddings");
		expect(buildEmbeddingsEndpoint("http://localhost:11434/api/embed")).toBe("http://localhost:11434/api/embed");
		expect(isLocalEndpoint("http://localhost:11434/v1")).toBe(true);
		expect(isLocalEndpoint("https://api.openai.com/v1")).toBe(false);
	});

	it("未配置时关闭语义索引，远程接口复用主 Key，本地不发送 Key", () => {
		expect(isEmbeddingsEnabled(DEFAULT_SETTINGS)).toBe(false);
		expect(resolveEmbeddingApiKey({ ...DEFAULT_SETTINGS, embeddingBaseUrl: "https://api.openai.com/v1", apiKey: "main-key" })).toBe("main-key");
		expect(resolveEmbeddingApiKey({ ...DEFAULT_SETTINGS, embeddingBaseUrl: "http://localhost:11434/v1", apiKey: "main-key" })).toBe("");
		expect(resolveEmbeddingApiKey({ ...DEFAULT_SETTINGS, embeddingBaseUrl: "https://api.openai.com/v1", embeddingApiKey: "embed-key", apiKey: "main-key" })).toBe("embed-key");
	});

	it("量化向量与余弦相似度保持方向一致", () => {
		expect(quantizeEmbedding([0.5, -0.25])).toEqual([500, -250]);
		expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
		expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
		expect(cosineSimilarity([1, 0], [1, 1])).toBeCloseTo(Math.SQRT1_2);
		expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
	});
});

describe("EmbeddingClient", () => {
	it("兼容 OpenAI data 与 Ollama embeddings 两种返回格式", async () => {
		const calls: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];
		const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
			calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
			const body = JSON.parse(String(init.body));
			return {
				ok: true,
				json: async () =>
					body.model === "ollama-model"
						? { embeddings: [[0.2, 0.4], [0.1, 0.3]] }
						: { data: [{ embedding: [0.5, 0.5] }, { embedding: [0.1, 0.2] }] },
			} as Response;
		});

		const openai = new EmbeddingClient(
			{ ...DEFAULT_SETTINGS, embeddingBaseUrl: "https://api.openai.com/v1", embeddingModel: "text-embedding-3-small", apiKey: "k" },
			fetchImpl
		);
		expect(await openai.embed(["a", "b"])).toEqual([[500, 500], [100, 200]]);
		expect(calls[0].url).toBe("https://api.openai.com/v1/embeddings");
		expect(calls[0].headers.Authorization).toBe("Bearer k");

		const ollama = new EmbeddingClient(
			{ ...DEFAULT_SETTINGS, embeddingBaseUrl: "http://localhost:11434/v1", embeddingModel: "ollama-model", apiKey: "k" },
			fetchImpl
		);
		expect(await ollama.embed(["a", "b"])).toEqual([[200, 400], [100, 300]]);
		expect(calls[1].headers.Authorization).toBeUndefined();
	});

	it("HTTP 失败时抛出明确错误", async () => {
		const fetchImpl = vi.fn(async () => ({ ok: false, status: 500, text: async () => "boom" }) as Response);
		const client = new EmbeddingClient(
			{ ...DEFAULT_SETTINGS, embeddingBaseUrl: "http://localhost:11434/v1" },
			fetchImpl
		);
		await expect(client.embedOne("hello")).rejects.toThrow("Embeddings 请求失败（HTTP 500）: boom");
	});
});
