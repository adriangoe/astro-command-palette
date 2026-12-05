import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterCommands, normalizeSlashAliases, scoreTextMatch } from '../dist/client/search.js';

const SAMPLE_ITEMS = [
	{
		id: 'page:home',
		label: 'Overview',
		group: 'Pages',
		kind: 'link',
		href: '/',
		keywords: ['home', 'start'],
	},
	{
		id: 'page:work',
		label: 'Experience',
		group: 'Pages',
		kind: 'link',
		href: '/work',
	},
	{
		id: 'role:acme',
		label: 'Staff Software Engineer & Tech Lead',
		subtitle: 'Acme AI (Data Platform) · 2022 – Present',
		group: 'Experience',
		kind: 'link',
		href: '/work#acme',
		searchOnly: true,
		keywords: ['Berlin, Germany', 'Aurora', 'metadata', 'provenance'],
	},
	{
		id: 'role:stream',
		label: 'Software Engineer',
		subtitle: 'StreamCo (Audio Engine) · 2019 – 2022',
		group: 'Experience',
		body: 'Built "clean" rights-management systems [v2] for streaming media and automated licensing.',
		kind: 'link',
		href: '/work#stream',
		searchOnly: true,
		keywords: ['San Francisco, CA', 'C++', 'audio'],
	},
	{
		id: 'pub:aurora-2',
		label: 'Aurora 2.5: Scaling Distributed Training',
		subtitle: 'arXiv:2507.01234',
		group: 'Publications',
		kind: 'link',
		href: '/publications#aurora-2',
		searchOnly: true,
	},
	{
		id: 'action:email',
		label: 'Copy email',
		hint: 'hello@example.com',
		group: 'Actions',
		kind: 'copy',
		copyText: 'hello@example.com',
		slash: 'email',
		priority: 20,
	},
	{
		id: 'action:theme',
		label: 'Toggle theme',
		group: 'Actions',
		kind: 'action',
		slash: ['theme', 'dark', 'light'],
		priority: 15,
	},
	{
		id: 'secret:notes',
		label: 'Field Notes Archive',
		subtitle: 'Personal notebook · essays',
		group: 'Commands',
		kind: 'link',
		href: '/notes/archive',
		slash: ['notes', 'notse'],
		priority: 30,
		hidden: true,
	},
];

describe('scoreTextMatch', () => {
	it('ranks exact > prefix > word-boundary > substring', () => {
		const exact = scoreTextMatch('Experience', 'experience');
		const prefix = scoreTextMatch('Experience & Education', 'experience');
		const wordBoundary = scoreTextMatch('Work Experience', 'experience');
		const substring = scoreTextMatch('Inexperience', 'experience');

		assert.ok(exact !== null && prefix !== null && wordBoundary !== null && substring !== null);
		assert.ok(exact > prefix);
		assert.ok(prefix > wordBoundary);
		assert.ok(wordBoundary > substring);
	});

	it('rejects scattered subsequences and mid-word body prose hits while matching punctuation-bounded words', () => {
		assert.equal(scoreTextMatch('Synth Studio Lab', 'ssl'), null);
		assert.equal(scoreTextMatch('Cloud (Audio Engine)', 'cae'), null);
		assert.equal(
			scoreTextMatch('Built rights management systems', 'gem', { wordBoundaryOnly: true }),
			null
		);
		assert.ok(
			scoreTextMatch('Foundation models including Atlas and Alpha', 'alp', {
				wordBoundaryOnly: true,
			}) !== null
		);
		assert.ok(
			scoreTextMatch('Built "clean" [v2] tools', 'clean', { wordBoundaryOnly: true }) !== null
		);
		assert.ok(
			scoreTextMatch('Built "clean" [v2] tools', 'v2', { wordBoundaryOnly: true }) !== null
		);
	});

	it('normalizes hyphens and underscores seamlessly', () => {
		assert.equal(scoreTextMatch('Data Platform', 'data-platform'), 120);
		assert.equal(scoreTextMatch('snake_case', 'snake_case'), 120);
		assert.equal(scoreTextMatch('Copy email', 'copy-email'), 120);
	});
});

describe('normalizeSlashAliases', () => {
	it('strips leading slashes, trims, and lowercases aliases', () => {
		assert.deepEqual(normalizeSlashAliases(['/Notes', ' notse ', '']), ['notes', 'notse']);
		assert.deepEqual(normalizeSlashAliases('/email'), ['email']);
		assert.deepEqual(normalizeSlashAliases(undefined), []);
	});
});

describe('filterCommands', () => {
	it('returns non-hidden, non-searchOnly items in browse mode and supports showBrowse: false', () => {
		const browse = filterCommands(SAMPLE_ITEMS, '   ');
		assert.equal(browse.mode, 'browse');
		assert.deepEqual(
			browse.results.map((r) => r.item.id),
			['page:home', 'page:work', 'action:email', 'action:theme']
		);

		const promptOnly = filterCommands(SAMPLE_ITEMS, '', { showBrowse: false });
		assert.equal(promptOnly.mode, 'browse');
		assert.deepEqual(promptOnly.results, []);
	});

	it('keeps hidden slash commands out of normal search queries', () => {
		const { mode, results } = filterCommands(SAMPLE_ITEMS, 'notes');
		assert.equal(mode, 'search');
		assert.equal(results.length, 0);
	});

	it('reveals hidden slash commands in priority order, handles double slashes, and tracks matchedAlias', () => {
		const bareSlash = filterCommands(SAMPLE_ITEMS, '/');
		assert.equal(bareSlash.mode, 'slash');
		assert.deepEqual(
			bareSlash.results.map((r) => r.item.id),
			['secret:notes', 'action:email', 'action:theme']
		);

		const typo = filterCommands(SAMPLE_ITEMS, '/notse');
		assert.equal(typo.mode, 'slash');
		assert.equal(typo.results[0]?.item.id, 'secret:notes');
		assert.equal(typo.results[0]?.matchedSlash, 'notes');
		assert.equal(typo.results[0]?.matchedAlias, 'notse');

		// Double slash (pressing / then typing /dark) still resolves cleanly
		const doubleSlash = filterCommands(SAMPLE_ITEMS, '//dark');
		assert.equal(doubleSlash.mode, 'slash');
		assert.equal(doubleSlash.results[0]?.item.id, 'action:theme');
		assert.equal(doubleSlash.results[0]?.matchedSlash, 'theme');
		assert.equal(doubleSlash.results[0]?.matchedAlias, 'dark');
	});

	it('supports multi-token queries spanning label, subtitle, keywords, punctuation-bounded body prose, and hyphens', () => {
		const multi = filterCommands(SAMPLE_ITEMS, 'acme berlin');
		assert.equal(multi.mode, 'search');
		assert.deepEqual(
			multi.results.map((r) => r.item.id),
			['role:acme']
		);

		const quotedBodyHit = filterCommands(SAMPLE_ITEMS, 'clean');
		assert.deepEqual(
			quotedBodyHit.results.map((r) => r.item.id),
			['role:stream']
		);

		const hyphenQuery = filterCommands(SAMPLE_ITEMS, 'data-platform');
		assert.deepEqual(
			hyphenQuery.results.map((r) => r.item.id),
			['role:acme']
		);

		// Mid-word "gem" inside "management" should not falsely match role:stream
		const noMidWordBody = filterCommands(SAMPLE_ITEMS, 'gem');
		assert.equal(
			noMidWordBody.results.some((r) => r.item.id === 'role:stream'),
			false
		);
	});

	it('ranks direct label matches ahead of keyword-only matches', () => {
		const { results } = filterCommands(SAMPLE_ITEMS, 'aurora');
		assert.equal(results[0]?.item.id, 'pub:aurora-2');
		assert.equal(results[1]?.item.id, 'role:acme');
	});

	it('supports space- and hyphen-separated slash sub-commands with priority ordering', () => {
		const printCmds = [
			{
				id: 'print-cv',
				label: 'Print as resume',
				group: 'Actions',
				kind: 'action',
				slash: ['print', 'print-cv', 'cv'],
				priority: 10,
			},
			{
				id: 'print-guide',
				label: 'Print field guide',
				group: 'Actions',
				kind: 'action',
				slash: ['print-guide', 'print guide', 'print'],
				hidden: true,
				priority: 0,
			},
		];

		const both = filterCommands(printCmds, '/print');
		assert.deepEqual(
			both.results.map((r) => r.item.id),
			['print-cv', 'print-guide']
		);

		assert.equal(filterCommands(printCmds, '/print guide').results[0]?.item.id, 'print-guide');
		assert.equal(filterCommands(printCmds, '/print-guide').results[0]?.item.id, 'print-guide');
		assert.equal(filterCommands(printCmds, '/print cv').results[0]?.item.id, 'print-cv');
	});
});
