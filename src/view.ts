import {
	ExtraButtonComponent,
	ItemView,
	Notice,
	TFile,
	ToggleComponent,
	type WorkspaceLeaf,
} from "obsidian";
import type { ProgressStage } from "./analyzer";
import type AINoteInsightsPlugin from "./main";
import type { AnalysisResult } from "./types";

export const AI_INSIGHTS_VIEW_TYPE = "ai-note-insights-view";

const STAGE_LABELS: Record<ProgressStage, string> = {
	related: "正在分析语义相关笔记…",
	summary: "正在提炼一句话总结…",
	evolution: "正在梳理观点变迁…",
};

function getTitle(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1);
	return name.replace(/\.md$/i, "");
}

export class AIInsightsView extends ItemView {
	private activePath: string | null = null;
	private result: AnalysisResult | null = null;
	private status = "";
	private error: string | null = null;
	private busy = false;
	private abortController: AbortController | null = null;
	private bodyEl!: HTMLElement;
	private subtitleEl!: HTMLElement;
	private analyzeBtn!: HTMLButtonElement;
	private autoToggle!: ToggleComponent;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: AINoteInsightsPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return AI_INSIGHTS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "AI 笔记洞察";
	}

	getIcon(): string {
		return "sparkles";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("ai-insights-view");

		const header = root.createDiv({ cls: "ai-insights-header" });
		const titleWrap = header.createDiv();
		titleWrap.createEl("h4", { cls: "ai-insights-title", text: "AI 笔记洞察" });
		this.subtitleEl = titleWrap.createDiv({ cls: "ai-insights-subtitle" });

		const actions = header.createDiv({ cls: "ai-insights-actions" });
		const autoWrap = actions.createDiv({ cls: "ai-insights-auto" });
		autoWrap.createSpan({
			cls: "ai-insights-auto-label",
			text: "自动",
			attr: { title: "开启后打开笔记自动分析；关闭时需点击「分析」" },
		});
		this.autoToggle = new ToggleComponent(autoWrap)
			.setValue(this.plugin.settings.autoAnalyze)
			.onChange(async (value) => {
				this.plugin.settings.autoAnalyze = value;
				if (!value && this.busy) {
					this.abortController?.abort();
					this.abortController = null;
					this.busy = false;
					this.status = "";
					this.render();
				}
				await this.plugin.saveSettings();
			});
		this.analyzeBtn = actions.createEl("button", {
			cls: "mod-cta ai-insights-analyze-btn",
			text: "分析",
		});
		this.analyzeBtn.addEventListener("click", () => void this.runAnalysis());
		new ExtraButtonComponent(actions)
			.setIcon("copy")
			.setTooltip("复制分析结果")
			.onClick(() => void this.copyResult());

		this.bodyEl = root.createDiv({ cls: "ai-insights-body" });
		await this.update();
	}

	async onClose(): Promise<void> {
		this.abortController?.abort();
		this.abortController = null;
	}

	async update(): Promise<void> {
		const activeFile = this.app.workspace.getActiveFile();
		const nextPath = activeFile?.path ?? null;
		if (this.busy && nextPath === this.activePath) {
			this.render();
			return;
		}
		this.abortController?.abort();
		this.abortController = null;
		this.activePath = nextPath;
		this.error = null;
		this.status = "";
		this.busy = false;
		this.result = activeFile ? this.plugin.getCachedResult(activeFile) : null;
		this.render();
		if (activeFile && this.plugin.settings.autoAnalyze && !this.result) {
			void this.runAnalysis();
		}
	}

	async runAnalysis(): Promise<void> {
		if (this.busy) return;
		const file = this.app.workspace.getActiveFile();
		if (!file) {
			this.error = "请先打开一篇笔记";
			this.render();
			return;
		}
		if (!this.plugin.isConfigured()) {
			this.error = "请先在「设置 → 第三方插件 → AI 笔记洞察」中填写 API 地址与模型名称";
			this.render();
			return;
		}
		const controller = new AbortController();
		this.abortController = controller;
		this.activePath = file.path;
		this.busy = true;
		this.error = null;
		this.result = null;
		this.status = "正在准备知识库上下文…";
		this.render();
		try {
			const result = await this.plugin.analyzeActive(
				file,
				(stage) => {
					if (controller !== this.abortController) return;
					this.status = STAGE_LABELS[stage];
					this.render();
				},
				controller.signal
			);
			if (controller !== this.abortController) return;
			this.result = result;
		} catch (error) {
			if (controller !== this.abortController) return;
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			if (controller === this.abortController) {
				this.busy = false;
				this.status = "";
				this.abortController = null;
				this.render();
			}
		}
	}

	private render(): void {
		const title = this.activePath ? getTitle(this.activePath) : "未打开笔记";
		let subtitle = title;
		if (this.busy) subtitle += ` · ${this.status}`;
		else if (this.result) {
			const time = new Date(this.result.analyzedAt).toLocaleTimeString("zh-CN", {
				hour: "2-digit",
				minute: "2-digit",
			});
			subtitle += ` · 已分析 ${time}`;
		}
		this.subtitleEl.textContent = subtitle;
		if (this.autoToggle.getValue() !== this.plugin.settings.autoAnalyze) {
			this.autoToggle.setValue(this.plugin.settings.autoAnalyze);
		}
		this.analyzeBtn.disabled = this.busy;
		this.analyzeBtn.textContent = this.busy ? "分析中…" : "分析";
		this.bodyEl.empty();

		if (this.error) {
			this.bodyEl.createDiv({ cls: "ai-insights-error", text: this.error });
		}
		if (!this.activePath) {
			this.bodyEl.createDiv({
				cls: "ai-insights-empty",
				text: "打开一篇笔记后，点击「分析」即可结合知识库生成相关笔记、一句话总结和观点变迁。",
			});
			return;
		}
		if (this.busy) {
			this.bodyEl.createDiv({ cls: "ai-insights-empty", text: this.status });
			return;
		}
		if (!this.result) {
			this.bodyEl.createDiv({
				cls: "ai-insights-empty",
				text: "点击「分析」让 AI 结合知识库内容解读当前笔记。",
			});
			return;
		}
		this.renderSummary(this.result);
		this.renderEvolution(this.result);
		this.renderRelated(this.result);
	}

	private addSection(title: string, badge?: string): HTMLElement {
		const section = this.bodyEl.createDiv({ cls: "ai-insights-section" });
		const heading = section.createDiv({ cls: "ai-insights-section-heading" });
		heading.createSpan({ cls: "ai-insights-section-title", text: title });
		if (badge) {
			heading.createSpan({ cls: "ai-insights-badge", text: badge });
		}
		return section;
	}

	private renderRelated(result: AnalysisResult): void {
		const section = this.addSection("语义相关笔记", `${result.related.length} 篇`);
		if (result.related.length === 0) {
			section.createDiv({
				cls: "ai-insights-empty",
				text: "未发现与核心思想明显相关的笔记。",
			});
			return;
		}
		for (const item of result.related) {
			const card = section.createDiv({ cls: "ai-insights-card", attr: { tabindex: "0", role: "button" } });
			const top = card.createDiv({ cls: "ai-insights-card-top" });
			top.createSpan({ cls: "ai-insights-card-name", text: getTitle(item.path) });
			if (item.score > 0) {
				top.createSpan({ cls: "ai-insights-score", text: `${item.score}%` });
			}
			card.createDiv({ cls: "ai-insights-card-path", text: item.path });
			if (item.coreIdea) {
				card.createDiv({ cls: "ai-insights-card-line", text: `核心思想：${item.coreIdea}` });
			}
			if (item.relation) {
				card.createDiv({ cls: "ai-insights-card-line", text: `关联：${item.relation}` });
			}
			const open = (event: MouseEvent | KeyboardEvent): void => {
				const file = this.app.vault.getAbstractFileByPath(item.path);
				if (!(file instanceof TFile)) return;
				const leaf = this.app.workspace.getLeaf(
					event instanceof MouseEvent && (event.ctrlKey || event.metaKey)
				);
				void leaf.openFile(file);
			};
			card.addEventListener("click", open);
			card.addEventListener("keydown", (event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					open(event);
				}
			});
			card.addEventListener("mouseover", (event) => {
				this.app.workspace.trigger("hover-link", {
					event,
					source: AI_INSIGHTS_VIEW_TYPE,
					hoverParent: this.contentEl,
					targetEl: card,
					linktext: item.path,
				});
			});
		}
	}

	private renderSummary(result: AnalysisResult): void {
		const section = this.addSection("一句话总结");
		section.createDiv({
			cls: "ai-insights-summary",
			text: result.summary || "未能生成总结，请重试。",
		});
	}

	private renderEvolution(result: AnalysisResult): void {
		const section = this.addSection("观点变迁");
		const evolution = result.evolution;
		if (!evolution) {
			section.createDiv({
				cls: "ai-insights-empty",
				text: "未找到可用于对比的相关笔记，暂无法分析观点变迁。",
			});
			return;
		}
		if (evolution.timeline.length > 0) {
			const timeline = section.createEl("ul", { cls: "ai-insights-timeline" });
			for (const point of evolution.timeline) {
				const row = timeline.createEl("li", {
					cls: `ai-insights-timeline-item${point.isCurrent ? " is-current" : ""}`,
				});
				const dateRow = row.createDiv({ cls: "ai-insights-timeline-date" });
				dateRow.createSpan({ text: point.created || "日期未知" });
				if (point.isCurrent) {
					dateRow.createSpan({ cls: "ai-insights-timeline-now", text: "现在" });
				} else if (point.path) {
					dateRow.createSpan({ cls: "ai-insights-timeline-path", text: getTitle(point.path) });
				}
				row.createDiv({ cls: "ai-insights-timeline-view", text: point.view || "—" });
				if (point.path && !point.isCurrent) {
					row.setAttribute("title", point.path);
					row.addEventListener("click", () => {
						const file = this.app.vault.getAbstractFileByPath(point.path);
						if (file instanceof TFile) void this.app.workspace.getLeaf(false).openFile(file);
					});
				}
			}
		}
		if (evolution.changes.length > 0) {
			section.createDiv({ cls: "ai-insights-subheading", text: "观点的变化" });
			for (const change of evolution.changes) {
				const card = section.createDiv({ cls: "ai-insights-card" });
				if (change.from || change.to) {
					card.createDiv({
						cls: "ai-insights-card-line",
						text: `${change.from || "早期观点"} → ${change.to || "当前笔记"}`,
					});
				}
				card.createDiv({ text: change.shift });
			}
		}
		if (evolution.conclusion) {
			section.createDiv({ cls: "ai-insights-subheading", text: "总体结论" });
			section.createDiv({ cls: "ai-insights-summary", text: evolution.conclusion });
		}
		if (
			evolution.timeline.length === 0 &&
			evolution.changes.length === 0 &&
			!evolution.conclusion
		) {
			section.createDiv({ cls: "ai-insights-empty", text: "本次未解析出明确的观点变迁。" });
		}
	}

	private async copyResult(): Promise<void> {
		if (!this.result) {
			new Notice("暂无可复制的分析结果");
			return;
		}
		const lines: string[] = [`# ${this.activePath ? getTitle(this.activePath) : ""} · AI 笔记洞察`, ""];
		lines.push("## 一句话总结", this.result.summary, "");
		lines.push("## 观点变迁");
		const evolution = this.result.evolution;
		if (evolution) {
			for (const point of evolution.timeline) {
				lines.push(`- ${point.created || "日期未知"} ${point.path ? `[[${point.path}]]` : ""}：${point.view}`);
			}
			for (const change of evolution.changes) {
				lines.push(`- ${change.from} → ${change.to}：${change.shift}`);
			}
			if (evolution.conclusion) lines.push("", evolution.conclusion);
		}
		lines.push("", "## 语义相关笔记");
		for (const item of this.result.related) {
			lines.push(`- [[${item.path}]]（${item.score}%）${item.coreIdea}${item.relation ? ` — ${item.relation}` : ""}`);
		}
		try {
			await navigator.clipboard.writeText(lines.join("\n"));
			new Notice("已复制分析结果");
		} catch {
			new Notice("复制失败，请检查剪贴板权限");
		}
	}
}
