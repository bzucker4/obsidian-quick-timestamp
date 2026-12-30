// Pure helpers for daily-note insertion. No Obsidian imports, so they can be unit tested in Node.

/** The core Daily Notes plugin's own default date format. */
export const DEFAULT_DAILY_FORMAT = 'YYYY-MM-DD';

/** The parts of the core Daily Notes plugin's options that decide where today's note lives. */
export interface DailyNoteOptions {
	folder?: string;
	format?: string;
}

/**
 * The vault path of today's daily note, given the core plugin's options and a function that formats
 * today's date with a Moment.js format string.
 */
export function dailyNotePath(options: DailyNoteOptions, formatToday: (format: string) => string): string {
	const format = options.format?.trim() || DEFAULT_DAILY_FORMAT;
	const folder = (options.folder ?? '')
		.split('/')
		.filter((part) => part.trim() !== '')
		.join('/');
	const name = formatToday(format);
	return folder === '' ? `${name}.md` : `${folder}/${name}.md`;
}

/** The index of the line that is exactly the given heading, ignoring surrounding spaces, or -1. */
export function findHeadingLine(lines: readonly string[], heading: string): number {
	const wanted = heading.trim();
	return lines.findIndex((line) => line.trim() === wanted);
}
