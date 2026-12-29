export type ElOptions = { cls?: string; text?: string; attr?: Record<string, string> };

export class FakeElement {
	children: FakeElement[] = [];
	textContent = "";
	classes = new Set<string>();
	attrs: Record<string, string> = {};
	listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
	disabled = false;

	constructor(opts?: ElOptions) {
		if (opts?.cls) opts.cls.split(/\s+/).forEach((name) => this.classes.add(name));
		if (opts?.text !== undefined) this.textContent = opts.text;
		if (opts?.attr) this.attrs = { ...opts.attr };
	}

	addClass(name: string): void {
		this.classes.add(name);
	}

	setAttribute(key: string, value: string): void {
		this.attrs[key] = value;
	}

	addEventListener(type: string, handler: (...args: unknown[]) => void): void {
		(this.listeners[type] ??= []).push(handler);
	}

	empty(): void {
		this.children = [];
	}

	createDiv(opts?: ElOptions): FakeElement {
		const el = new FakeElement(opts);
		this.children.push(el);
		return el;
	}

	createSpan(opts?: ElOptions): FakeElement {
		return this.createDiv(opts);
	}

	createEl(_tag: string, opts?: ElOptions): FakeElement {
		return this.createDiv(opts);
	}

	all(): FakeElement[] {
		return [this, ...this.children.flatMap((child) => child.all())];
	}
}

export const toggleCreations = { count: 0 };

export class ItemView {
	contentEl: FakeElement;
	app: unknown;

	constructor(leaf: { app: unknown }) {
		this.contentEl = new FakeElement();
		this.app = leaf.app;
	}
}

export class ToggleComponent {
	constructor(_containerEl: unknown) {
		toggleCreations.count += 1;
	}

	setValue(_value: boolean): this {
		return this;
	}

	onChange(_handler: (value: boolean) => unknown): this {
		return this;
	}
}

export class ExtraButtonComponent {
	constructor(_containerEl: unknown) {}

	setIcon(_icon: string): this {
		return this;
	}

	setTooltip(_tooltip: string): this {
		return this;
	}

	onClick(_handler: () => unknown): this {
		return this;
	}
}

export class Notice {
	constructor(_message: string) {}
}

export class TAbstractFile {
	path = "";
}

export class TFile extends TAbstractFile {
	extension = "md";
	stat = { ctime: 0, mtime: 0 };

	constructor(init?: Partial<Pick<TFile, "path" | "stat" | "extension">>) {
		super();
		if (init?.path !== undefined) this.path = init.path;
		if (init?.stat !== undefined) this.stat = init.stat;
		if (init?.extension !== undefined) this.extension = init.extension;
	}
}

export class Plugin {
	app: unknown;
	constructor(app: unknown) {
		this.app = app;
	}
	async loadData(): Promise<unknown> {
		return null;
	}
	async saveData(_data: unknown): Promise<void> {}
	registerEvent(_ref: unknown): void {}
	registerView(_type: string, _factory: unknown): void {}
	registerHoverLinkSource(_source: string, _info: unknown): void {}
	addRibbonIcon(_icon: string, _title: string, _callback: unknown): void {}
	addCommand(_command: unknown): void {}
	addSettingTab(_tab: unknown): void {}
}

export class PluginSettingTab {
	containerEl: FakeElement;
	constructor(_app: unknown, _plugin: unknown) {
		this.containerEl = new FakeElement();
	}
}

export class App {}

export class Setting {
	constructor(_containerEl: unknown) {}
	setName(_name: string): this { return this; }
	setDesc(_desc: string): this { return this; }
}
