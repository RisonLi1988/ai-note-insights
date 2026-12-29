import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { AIClient } from "./ai-client";
import type AINoteInsightsPlugin from "./main";

export class AINoteInsightsSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: AINoteInsightsPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "AI 笔记洞察设置" });
		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "支持任何兼容 OpenAI Chat Completions 接口的服务（OpenAI、DeepSeek、Ollama 等）。笔记内容会发送至你填写的 API 地址，API Key 保存在本地插件配置中。",
		});

		new Setting(containerEl)
			.setName("API 地址")
			.setDesc("例如 https://api.openai.com/v1 或 http://localhost:11434/v1")
			.addText((text) =>
				text
					.setPlaceholder("https://api.openai.com/v1")
					.setValue(this.plugin.settings.baseUrl)
					.onChange(async (value) => {
						this.plugin.settings.baseUrl = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("API Key")
			.setDesc("本地模型（如 Ollama）可留空")
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("模型名称")
			.setDesc("例如 gpt-4o-mini、deepseek-chat、qwen2.5:7b")
			.addText((text) =>
				text
					.setPlaceholder("gpt-4o-mini")
					.setValue(this.plugin.settings.model)
					.onChange(async (value) => {
						this.plugin.settings.model = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("测试连接")
			.setDesc("发送一条极短请求验证地址、密钥与模型是否可用")
			.addButton((button) =>
				button.setButtonText("测试").onClick(async () => {
					button.setDisabled(true);
					try {
						const client = new AIClient(this.plugin.settings);
						const reply = await client.chat([{ role: "user", content: "只回复 OK" }]);
						new Notice(`连接成功：${reply.slice(0, 80)}`);
					} catch (error) {
						new Notice(error instanceof Error ? error.message : String(error));
					} finally {
						button.setDisabled(false);
					}
				})
			);

		new Setting(containerEl)
			.setName("温度")
			.setDesc("越低越稳定，分析类任务建议 0.2")
			.addSlider((slider) =>
				slider
					.setLimits(0, 1, 0.1)
					.setValue(this.plugin.settings.temperature)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.temperature = value;
						await this.plugin.saveSettings();
					})
			);

		this.addNumberSetting("maxTokens", "最大输出 Token", "单次 AI 回复上限", 256, 32768, 256);
		this.addNumberSetting("timeoutMs", "请求超时（毫秒）", "本地大模型可适当调大", 5000, 300000, 1000);
		this.addNumberSetting("maxCandidateNotes", "精排候选数量", "从持久化索引中混合检索后取前 N 篇送入 AI 精排", 1, 200, 1);
		this.addNumberSetting("maxCharsPerNote", "单篇笔记字符上限", "仅对入选候选与当前笔记生效，超出部分截断，用于控制 token 消耗", 200, 20000, 100);
		this.addNumberSetting("maxRelatedNotes", "相关笔记返回数量", "语义相关笔记最多展示几篇", 1, 30, 1);

		new Setting(containerEl)
			.setName("打开笔记时自动分析")
			.setDesc("开启后切换笔记会自动调用 AI（会产生费用）；关闭时需手动点击分析")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoAnalyze)
					.onChange(async (value) => {
						this.plugin.settings.autoAnalyze = value;
						await this.plugin.saveSettings();
					})
			);

		containerEl.createEl("h3", { text: "索引与语义检索" });

		new Setting(containerEl)
			.setName("索引文件路径")
			.setDesc("保存在笔记库中的单个 Markdown 文件，随笔记库同步、多设备共享；修改后会自动生成新索引")
			.addText((text) =>
				text
					.setPlaceholder("AI 笔记洞察索引.md")
					.setValue(this.plugin.settings.indexPath)
					.onChange(async (value) => {
						this.plugin.settings.indexPath = value.trim() || "AI 笔记洞察索引.md";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("重建索引")
			.setDesc("清除并重新生成索引文件（含向量），用于模型或设置变更后刷新")
			.addButton((button) =>
				button.setButtonText("重建").onClick(async () => {
					button.setDisabled(true);
					try {
						await this.plugin.rebuildIndex();
						new Notice("索引已重建");
					} finally {
						button.setDisabled(false);
					}
				})
			);

		containerEl.createEl("p", {
			cls: "setting-item-description",
			text: "配置 Embeddings 接口后，会为每篇笔记生成向量并写入上述索引文件，多设备共享、避免重复索引；留空则仅使用本地关键词与标签双链索引。推荐本地 Ollama：地址 http://localhost:11434/v1，模型 nomic-embed-text 或 bge-m3。",
		});

		new Setting(containerEl)
			.setName("Embeddings 地址")
			.setDesc("兼容 OpenAI /v1/embeddings 或 Ollama /v1/embeddings；留空关闭向量索引")
			.addText((text) =>
				text
					.setPlaceholder("http://localhost:11434/v1")
					.setValue(this.plugin.settings.embeddingBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.embeddingBaseUrl = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Embeddings 模型")
			.setDesc("如 nomic-embed-text、bge-m3、text-embedding-3-small")
			.addText((text) =>
				text
					.setPlaceholder("nomic-embed-text")
					.setValue(this.plugin.settings.embeddingModel)
					.onChange(async (value) => {
						this.plugin.settings.embeddingModel = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Embeddings API Key")
			.setDesc("本地 Ollama 留空；远程服务留空时复用上方 API Key")
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("可选")
					.setValue(this.plugin.settings.embeddingApiKey)
					.onChange(async (value) => {
						this.plugin.settings.embeddingApiKey = value;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("排除文件夹")
			.setDesc("每行或逗号分隔一个文件夹路径，不纳入知识库分析")
			.addTextArea((area) =>
				area
					.setPlaceholder("Templates\nArchive")
					.setValue(this.plugin.settings.excludeFolders.join("\n"))
					.onChange(async (value) => {
						this.plugin.settings.excludeFolders = value
							.split(/[\n,，]/)
							.map((item) => item.trim())
							.filter(Boolean);
						await this.plugin.saveSettings();
					})
			);
	}

	private addNumberSetting(
		key: "maxTokens" | "timeoutMs" | "maxCandidateNotes" | "maxCharsPerNote" | "maxRelatedNotes",
		name: string,
		desc: string,
		min: number,
		max: number,
		step: number
	): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings[key]))
					.onChange(async (value) => {
						const parsed = Number(value);
						if (!Number.isFinite(parsed)) return;
						this.plugin.settings[key] = Math.max(min, Math.min(max, Math.round(parsed / step) * step));
						await this.plugin.saveSettings();
					})
			);
	}
}
