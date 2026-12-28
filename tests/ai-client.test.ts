import { describe, expect, it, vi } from "vitest";
import { AIClient, AIRequestError, boundFetch, buildChatEndpoint, extractJson } from "../src/ai-client";

const config = {
	baseUrl: "https://example.com/v1",
	apiKey: "sk-test",
	model: "test-model",
	temperature: 0.2,
	maxTokens: 1000,
	timeoutMs: 5000,
};

function mockResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
		text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
	} as Response;
}

describe("buildChatEndpoint", () => {
	it("自动补全 /chat/completions 并允许已包含该后缀的地址", () => {
		expect(buildChatEndpoint("https://api.openai.com/v1/")).toBe(
			"https://api.openai.com/v1/chat/completions"
		);
		expect(buildChatEndpoint("http://localhost:11434/v1/chat/completions")).toBe(
			"http://localhost:11434/v1/chat/completions"
		);
	});

	it("拒绝非 http(s) 地址", () => {
		expect(() => buildChatEndpoint("ftp://example.com")).toThrow(AIRequestError);
	});
});

describe("extractJson", () => {
	it("支持纯 JSON、代码块包裹和前后说明文字", () => {
		expect(extractJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
		expect(extractJson<{ a: number }>('```json\n{"a": 1,}\n```')).toEqual({ a: 1 });
		expect(extractJson<{ a: number }>('分析如下：\n{"a": 2}\n以上')).toEqual({ a: 2 });
	});

	it("非法输出抛出错误", () => {
		expect(() => extractJson("完全没有 JSON")).toThrow(AIRequestError);
	});
});

describe("AIClient", () => {
	it("发送兼容 OpenAI 的请求与鉴权头", async () => {
		const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
			mockResponse({ choices: [{ message: { content: '{"summary":"核心思想"}' } }] })
		);
		const client = new AIClient(config, fetchMock);
		const result = await client.chat([{ role: "user", content: "你好" }]);
		expect(result).toBe('{"summary":"核心思想"}');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://example.com/v1/chat/completions");
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer sk-test");
		expect(JSON.parse(init.body as string)).toMatchObject({
			model: "test-model",
			temperature: 0.2,
			max_tokens: 1000,
			messages: [{ role: "user", content: "你好" }],
		});
	});

	it("本地模型无 API Key 时不发送 Authorization", async () => {
		const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
			mockResponse({ choices: [{ message: { content: "OK" } }] })
		);
		await new AIClient({ ...config, apiKey: "", baseUrl: "http://localhost:11434/v1" }, fetchMock).chat([
			{ role: "user", content: "hi" },
		]);
		const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
	});

	it("HTTP 错误与空内容均抛出明确错误", async () => {
		const errorFetch = vi.fn(async () => mockResponse({ error: "bad key" }, 401));
		await expect(new AIClient(config, errorFetch).chat([{ role: "user", content: "hi" }])).rejects.toThrow(
			/HTTP 401/
		);
		const emptyFetch = vi.fn(async () => mockResponse({ choices: [{ message: { content: "" } }] }));
		await expect(new AIClient(config, emptyFetch).chat([{ role: "user", content: "hi" }])).rejects.toThrow(
			/为空/
		);
	});

	it("默认 fetch 包装保持全局上下文，避免 Electron 中 Illegal invocation", async () => {
		const original = globalThis.fetch;
		const receivers: unknown[] = [];
		globalThis.fetch = function (this: unknown, _url: string, _init: RequestInit) {
			receivers.push(this);
			return Promise.resolve(mockResponse({ choices: [{ message: { content: "OK" } }] }));
		} as typeof fetch;
		try {
			expect(await boundFetch("https://example.com", {})).toBeTruthy();
			expect(receivers).toEqual([globalThis]);
		} finally {
			globalThis.fetch = original;
		}
	});

	it("已取消的外部信号会中止请求", async () => {
		const controller = new AbortController();
		controller.abort();
		const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
			if (init.signal?.aborted) throw new Error("aborted");
			return mockResponse({ choices: [{ message: { content: "OK" } }] });
		});
		await expect(
			new AIClient(config, fetchMock).chat([{ role: "user", content: "hi" }], controller.signal)
		).rejects.toThrow(/超时或已取消/);
	});
});
