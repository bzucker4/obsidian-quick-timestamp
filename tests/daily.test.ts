import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyNotePath, findHeadingLine } from '../src/daily';

/** Stands in for moment().format(): returns a fixed date for the format it is given. */
const fakeToday = (format: string) => (format === 'YYYY-MM-DD' ? '2026-12-30' : `formatted(${format})`);

test('dailyNotePath uses the core plugin default format and the vault root when nothing is set', () => {
	assert.equal(dailyNotePath({}, fakeToday), '2026-12-30.md');
	assert.equal(dailyNotePath({ format: '  ', folder: '' }, fakeToday), '2026-12-30.md');
});

test('dailyNotePath puts the note in the configured folder, ignoring stray slashes', () => {
	assert.equal(dailyNotePath({ folder: 'Journal/Daily' }, fakeToday), 'Journal/Daily/2026-12-30.md');
	assert.equal(dailyNotePath({ folder: '/Journal/' }, fakeToday), 'Journal/2026-12-30.md');
});

test('dailyNotePath passes a custom format through to the date formatter', () => {
	assert.equal(dailyNotePath({ format: 'YYYY/MM/DD' }, fakeToday), 'formatted(YYYY/MM/DD).md');
});

test('findHeadingLine matches the heading exactly, not a longer heading that starts the same', () => {
	const lines = ['# Today', '## Logbook', 'old entry', '## Log', 'entry'];
	assert.equal(findHeadingLine(lines, '## Log'), 3);
});

test('findHeadingLine ignores surrounding spaces and returns -1 when the heading is missing', () => {
	assert.equal(findHeadingLine(['  ## Log  '], '## Log '), 0);
	assert.equal(findHeadingLine(['## Notes'], '## Log'), -1);
});
