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
		this.addNumberSetting("maxCandidateNotes", "精排候选数量", "先在本地按相关度粗排全库（每篇前 300 字），再取前 N 篇送入 AI 精排", 1, 200, 1);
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
