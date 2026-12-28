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

export class TFile {}
