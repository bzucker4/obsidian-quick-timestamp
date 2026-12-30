import {
	App,
	Editor,
	MarkdownView,
	Modal,
	Notice,
	Plugin,
	moment,
} from 'obsidian';
import { dailyNotePath, DailyNoteOptions, findHeadingLine } from './daily';
import {
	DEFAULT_SETTINGS,
	NamedFormat,
	AIPrefix,
	QuickTimestampSettings,
	QuickTimestampSettingTab,
} from './settings';

// Fields Obsidian supports at runtime but does not declare in its public types.
type ManifestWithFunding = { fundingUrl?: string };
// The core Daily Notes plugin is an internal plugin, so it lives in app.internalPlugins, not app.plugins.
type AppWithInternals = App & {
	internalPlugins?: {
		getPluginById(id: string): { enabled?: boolean; instance?: { options?: DailyNoteOptions } } | null;
	};
	commands?: {
		executeCommandById(id: string): boolean;
	};
};

/** The core Daily Notes plugin's id, which is also the id of its "Open today's daily note" command. */
const DAILY_NOTES_ID = 'daily-notes';
/** How long to wait for today's daily note to open, in milliseconds, and how often to check. */
const DAILY_NOTE_WAIT_MS = 3000;
const DAILY_NOTE_POLL_MS = 50;

export default class QuickTimestampPlugin extends Plugin {
	settings!: QuickTimestampSettings;

	async onload() {
		await this.loadSettings();

		this.addRibbonIcon('clock', 'Insert timestamp', async (_evt: MouseEvent) => {
			await this.insertDefaultTimestamp();
		});

		this.addCommand({
			id: 'insert-timestamp',
			name: 'Insert timestamp (default)',
			editorCallback: async (editor: Editor) => {
				await this.insertDefaultTimestamp(editor);
			},
		});

		this.addCommand({
			id: 'insert-timestamp-choose',
			name: 'Insert timestamp (choose format)',
			editorCallback: (editor: Editor) => {
				new TimestampModal(this.app, this, editor).open();
			},
		});

		this.addCommand({
			id: 'insert-timestamp-daily',
			name: 'Insert timestamp in daily note',
			callback: async () => {
				await this.insertInDailyNote();
			},
		});

		this.addCommand({
			id: 'insert-ai-stamp',
			name: 'Insert AI conversation stamp',
			editorCallback: (editor: Editor) => {
				new AIStampModal(this.app, this, editor).open();
			},
		});

		this.addCommand({
			id: 'insert-ai-stamp-default',
			name: 'Insert AI stamp (default prefix)',
			editorCallback: async (editor: Editor) => {
				const prefixObj = this.settings.aiPrefixes.find(p => p.prefix === this.settings.aiDefaultPrefix)
					|| this.settings.aiPrefixes[0];
				if (prefixObj) {
					await this.insertAIStamp(editor, prefixObj);
				}
			},
		});

		this.addCommand({
			id: 'support-developer',
			name: 'Support the developer',
			callback: () => {
				const url = (this.manifest as ManifestWithFunding).fundingUrl || 'https://github.com/sponsors/bzucker4';
				window.open(url, '_blank');
			},
		});

		this.addSettingTab(new QuickTimestampSettingTab(this.app, this));
	}

	onunload() {}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<QuickTimestampSettings>,
		);
		if (!this.settings.formats || this.settings.formats.length === 0) {
			this.settings.formats = DEFAULT_SETTINGS.formats;
		}
		if (!this.settings.aiPrefixes || this.settings.aiPrefixes.length === 0) {
			this.settings.aiPrefixes = DEFAULT_SETTINGS.aiPrefixes;
		} else if (typeof this.settings.aiPrefixes[0] === 'string') {
			this.settings.aiPrefixes = (this.settings.aiPrefixes as unknown as string[]).map(p => ({ prefix: p }));
		}
		if (!this.settings.aiDefaultPrefix) {
			this.settings.aiDefaultPrefix = DEFAULT_SETTINGS.aiDefaultPrefix;
		}
		if (this.settings.aiSeparator === undefined) {
			this.settings.aiSeparator = DEFAULT_SETTINGS.aiSeparator;
		}
		if (this.settings.aiUseCustomFormat === undefined) {
			this.settings.aiUseCustomFormat = DEFAULT_SETTINGS.aiUseCustomFormat;
		}
		if (!this.settings.aiFormat) {
			this.settings.aiFormat = DEFAULT_SETTINGS.aiFormat;
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	formatTimestamp(format: string): string {
		const now = new Date();
		if (format === 'locale') {
			return now.toLocaleString();
		}
		try {
			if (typeof moment !== 'undefined') {
				return moment().format(format);
			}
		} catch {
			// Fall back to the built-in token formatter if Moment rejects the format.
		}
		const pad = (n: number) => n.toString().padStart(2, '0');
		const tokens: Record<string, string> = {
			YYYY: now.getFullYear().toString(),
			MM: pad(now.getMonth() + 1),
			DD: pad(now.getDate()),
			HH: pad(now.getHours()),
			mm: pad(now.getMinutes()),
			ss: pad(now.getSeconds()),
		};
		let result = format;
		for (const [token, value] of Object.entries(tokens)) {
			result = result.replaceAll(token, value);
		}
		return result;
	}

	applyStyling(timestamp: string): string {
		let result = timestamp;
		if (this.settings.wrapInCode) {
			result = '`' + result + '`';
		}
		if (this.settings.wrapInBold) {
			result = '**' + result + '**';
		}
		return this.settings.prefix + result + this.settings.suffix;
	}

	getDefaultFormat(): NamedFormat {
		const idx = Math.min(
			this.settings.defaultFormatIndex,
			this.settings.formats.length - 1,
		);
		return this.settings.formats[idx] ?? this.settings.formats[0] ?? { name: 'ISO DateTime', format: 'YYYY-MM-DD HH:mm' };
	}

	async insertTimestamp(editor?: Editor, formatOverride?: string) {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const activeEditor = editor ?? view?.editor;
		if (!activeEditor) {
			new Notice('No active editor');
			return;
		}
		const fmt = formatOverride ?? this.getDefaultFormat().format;
		const raw = this.formatTimestamp(fmt);
		const finalText = this.applyStyling(raw);
		activeEditor.replaceSelection(finalText);
	}

	/** The ribbon and default command: today's daily note when "Prefer daily note" is on and it isn't open, otherwise the cursor. */
	async insertDefaultTimestamp(editor?: Editor) {
		if (this.settings.preferDailyNote && !this.isInTodaysDailyNote()) {
			await this.insertInDailyNote();
			return;
		}
		await this.insertTimestamp(editor);
	}

	private dailyNotesOptions(): DailyNoteOptions | null {
		const plugin = (this.app as AppWithInternals).internalPlugins?.getPluginById(DAILY_NOTES_ID);
		return plugin?.enabled ? plugin.instance?.options ?? {} : null;
	}

	private todaysDailyNotePath(options: DailyNoteOptions): string {
		return dailyNotePath(options, (format) => moment().format(format));
	}

	private isInTodaysDailyNote(): boolean {
		const options = this.dailyNotesOptions();
		const active = this.app.workspace.getActiveFile();
		return options !== null && active !== null && active.path === this.todaysDailyNotePath(options);
	}

	/** Open or create today's daily note through the core plugin's own command, so its folder, format and template apply. */
	private async openTodaysDailyNote(options: DailyNoteOptions): Promise<MarkdownView | null> {
		const path = this.todaysDailyNotePath(options);
		const app = this.app as AppWithInternals;
		if (!app.commands?.executeCommandById(DAILY_NOTES_ID)) return null;
		const deadline = Date.now() + DAILY_NOTE_WAIT_MS;
		while (Date.now() < deadline) {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (view?.file?.path === path) return view;
			await new Promise((r) => window.setTimeout(r, DAILY_NOTE_POLL_MS));
		}
		return null;
	}

	async insertInDailyNote() {
		const options = this.dailyNotesOptions();
		if (options === null) {
			new Notice('Daily notes core plugin is not enabled');
			return;
		}
		const view = await this.openTodaysDailyNote(options);
		if (!view) {
			new Notice('Could not open or create today’s daily note');
			return;
		}
		const editor = view.editor;
		const heading = this.settings.dailyNoteHeading.trim();
		let lines = editor.getValue().split('\n');
		let sectionStart = 0;
		let sectionEnd = lines.length;
		if (heading) {
			let headingLine = findHeadingLine(lines, heading);
			if (headingLine < 0) {
				const lastLine = editor.lastLine();
				const lastText = editor.getLine(lastLine);
				editor.setCursor(lastLine, lastText.length);
				editor.replaceSelection((lastText.trim() ? '\n\n' : '\n') + heading);
				lines = editor.getValue().split('\n');
				headingLine = lines.length - 1;
			}
			sectionStart = headingLine + 1;
			// Markdown heading line: matches "## Tasks" and "# Notes", rejects "#tag" and "- item".
			const MARKDOWN_HEADING = /^#{1,6}\s/;
			const nextHeading = lines.slice(sectionStart).findIndex((line) => MARKDOWN_HEADING.test(line));
			sectionEnd = nextHeading < 0 ? lines.length : sectionStart + nextHeading;
		}
		// Append after the last non-empty line of the section so each entry gets its own line.
		const sectionLines = lines.slice(sectionStart, sectionEnd);
		const lastFilled = sectionLines.map((line) => line.trim() !== '').lastIndexOf(true);
		const target = lastFilled < 0 ? -1 : sectionStart + lastFilled;
		if (target < 0) {
			if (sectionStart < sectionEnd) {
				editor.setCursor(sectionStart, 0);
			} else {
				const anchor = Math.max(sectionStart - 1, 0);
				editor.setCursor(anchor, (lines[anchor] ?? '').length);
				editor.replaceSelection('\n');
			}
		} else {
			editor.setCursor(target, (lines[target] ?? '').length);
			editor.replaceSelection('\n');
		}
		await this.insertTimestamp(editor);
	}

	async insertAIStamp(editor: Editor, prefixObj: AIPrefix) {
		const fmt = prefixObj.format
			|| (this.settings.aiUseCustomFormat ? this.settings.aiFormat : this.getDefaultFormat().format);
		const raw = this.formatTimestamp(fmt);
		const separator = prefixObj.separator ?? this.settings.aiSeparator ?? ' ';
		const stamp = `${prefixObj.prefix}${separator}${raw}`;
		const finalText = this.applyStyling(stamp);
		editor.replaceSelection(finalText);
	}
}

class TimestampModal extends Modal {
	plugin: QuickTimestampPlugin;
	editor: Editor;
	constructor(app: App, plugin: QuickTimestampPlugin, editor: Editor) {
		super(app);
		this.plugin = plugin;
		this.editor = editor;
	}
	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: 'Choose format' });
		for (const fmt of this.plugin.settings.formats) {
			const btn = contentEl.createEl('button', { text: fmt.name || fmt.format });
			btn.addClass('quick-timestamp-modal-button');
			btn.onclick = async () => {
				await this.plugin.insertTimestamp(this.editor, fmt.format);
				this.close();
			};
		}
	}
	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

class AIStampModal extends Modal {
	plugin: QuickTimestampPlugin;
	editor: Editor;
	constructor(app: App, plugin: QuickTimestampPlugin, editor: Editor) {
		super(app);
		this.plugin = plugin;
		this.editor = editor;
	}
	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: 'AI conversation stamp' });
		for (const prefixObj of this.plugin.settings.aiPrefixes) {
			const btn = contentEl.createEl('button', { text: prefixObj.prefix });
			btn.addClass('quick-timestamp-modal-button');
			btn.onclick = async () => {
				await this.plugin.insertAIStamp(this.editor, prefixObj);
				this.close();
			};
		}
	}
	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}
