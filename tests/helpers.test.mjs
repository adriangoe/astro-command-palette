import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	defineCommands,
	discoverPages,
	extractSearchText,
	itemsFromCollection,
	itemsFromPaths,
} from '../dist/helpers.js';

describe('itemsFromPaths', () => {
	it('normalizes Astro page paths, skips 404/dynamic/partials/non-pages, and applies order + overrides', () => {
		const items = itemsFromPaths(
			[
				'./src/pages/index.astro',
				'/src/pages/blog.astro',
				'/src/pages/about.astro',
				'/src/pages/notes/index.md',
				'./404.astro',
				'/src/pages/500.astro',
				'/src/pages/posts/[slug].astro',
				'/src/pages/_drafts/wip.astro',
				'./_partial.astro',
				'/src/pages/docs/[...slug].mdx',
				'/src/pages/api/health.ts',
				'/src/pages/feed.xml.js',
			],
			{
				order: ['/', '/about', '/blog'],
				overrides: {
					'/': { label: 'Overview', subtitle: 'Summary' },
					'/about': { label: 'About' },
				},
			}
		);

		assert.deepEqual(
			items.map((item) => ({ id: item.id, label: item.label, href: item.href })),
			[
				{ id: 'page:home', label: 'Overview', href: '/' },
				{ id: 'page:about', label: 'About', href: '/about' },
				{ id: 'page:blog', label: 'Blog', href: '/blog' },
				{ id: 'page:notes', label: 'Notes', href: '/notes' },
			]
		);
		assert.equal(items[0]?.subtitle, 'Summary');
	});

	it('respects string and RegExp exclusions and per-route exclude override', () => {
		const items = itemsFromPaths(
			['/index.astro', '/internal/debug.astro', '/secret.astro', '/about.astro'],
			{
				exclude: [/^\/internal\//],
				overrides: {
					'/secret': { exclude: true },
				},
			}
		);

		assert.deepEqual(
			items.map((i) => i.href),
			['/', '/about']
		);
	});

	it('assigns route-derived slash commands when autoSlash is enabled', () => {
		const items = itemsFromPaths(['/index.astro', '/about.astro', '/notes.astro'], {
			autoSlash: true,
			overrides: {
				'/': { slash: ['overview', 'home'] },
			},
		});

		assert.deepEqual(
			items.map((i) => ({ href: i.href, slash: i.slash })),
			[
				{ href: '/', slash: ['overview', 'home'] },
				{ href: '/about', slash: ['about'] },
				{ href: '/notes', slash: ['notes'] },
			]
		);
	});

	it('emits canonical trailing slashes on non-root routes when trailingSlash is always', () => {
		const items = itemsFromPaths(['/index.astro', '/blog.astro', '/about.astro'], {
			trailingSlash: 'always',
			order: ['/', '/about/', '/blog'],
			overrides: {
				'/about/': { label: 'About Me' },
			},
		});

		assert.deepEqual(
			items.map((i) => ({ label: i.label, href: i.href })),
			[
				{ label: 'Home', href: '/' },
				{ label: 'About Me', href: '/about/' },
				{ label: 'Blog', href: '/blog/' },
			]
		);
	});
});

describe('discoverPages', () => {
	it('discovers static routes, parses BOM/commented frontmatter, ignores block-scalar markers, and skips dynamic/partial/endpoint files', () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-pages-'));
		try {
			fs.mkdirSync(path.join(tmpRoot, 'notes'), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, 'guide'), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, 'posts'), { recursive: true });
			fs.mkdirSync(path.join(tmpRoot, '_partials'), { recursive: true });

			fs.writeFileSync(path.join(tmpRoot, 'index.astro'), '<h1>Home</h1>');
			fs.writeFileSync(path.join(tmpRoot, 'about.astro'), '<h1>About</h1>');
			fs.writeFileSync(
				path.join(tmpRoot, 'notes', 'index.md'),
				'\uFEFF---\ntitle: "Field Notes"\ndescription: ""\n---\nBody text\n'
			);
			fs.writeFileSync(
				path.join(tmpRoot, 'guide', 'index.md'),
				'---\ntitle: Guide # inline comment\ndescription: >-\n  folded block\n---\nBody\n'
			);
			fs.writeFileSync(path.join(tmpRoot, '404.astro'), '<h1>404</h1>');
			fs.writeFileSync(path.join(tmpRoot, '500.astro'), '<h1>500</h1>');
			fs.writeFileSync(path.join(tmpRoot, 'posts', '[slug].astro'), '<h1>Post</h1>');
			fs.writeFileSync(path.join(tmpRoot, '_partials', 'card.astro'), '<div>card</div>');
			fs.writeFileSync(path.join(tmpRoot, 'rss.xml.ts'), 'export function GET() {}');

			const items = discoverPages({
				pagesDir: tmpRoot,
				order: ['/', '/about', '/notes', '/guide'],
			});

			assert.deepEqual(
				items.map((i) => ({ href: i.href, label: i.label, subtitle: i.subtitle })),
				[
					{ href: '/', label: 'Home', subtitle: undefined },
					{ href: '/about', label: 'About', subtitle: undefined },
					{ href: '/notes', label: 'Field Notes', subtitle: undefined },
					{ href: '/guide', label: 'Guide', subtitle: undefined },
				]
			);
		} finally {
			fs.rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});

describe('itemsFromCollection & defineCommands', () => {
	it('maps collection entries, strips nulls, and deduplicates by id (first wins)', () => {
		const mapped = itemsFromCollection(
			[
				{ id: 'a', title: 'Alpha', draft: false },
				{ id: 'b', title: 'Beta', draft: true },
			],
			(entry) =>
				entry.draft
					? null
					: {
							id: `item:${entry.id}`,
							label: entry.title,
							group: 'Items',
							kind: 'link',
							href: `/items#${entry.id}`,
						}
		);

		const merged = defineCommands(mapped, false, null, [
			{
				id: 'item:a',
				label: 'Duplicate Alpha',
				group: 'Items',
				kind: 'link',
				href: '/duplicate',
			},
			{
				id: 'item:c',
				label: 'Gamma',
				group: 'Items',
				kind: 'action',
			},
		]);

		assert.deepEqual(
			merged.map((i) => ({ id: i.id, label: i.label })),
			[
				{ id: 'item:a', label: 'Alpha' },
				{ id: 'item:c', label: 'Gamma' },
			]
		);
	});
});

describe('extractSearchText', () => {
	it('strips Markdown/blockquotes/HTML, decodes named & numeric entities, preserves > and snake_case, and truncates cleanly', () => {
		const md =
			'## Heading\n> Quoted **dataset_metadata** &amp; [provenance](https://example.com) (a &gt; b, c &#x2192; d) &mdash; _italic_ &quot;clean&quot; systems&#8288;. <button type="button">quick action</button>!';
		assert.equal(
			extractSearchText(md),
			'Heading Quoted dataset_metadata & provenance (a > b, c → d) — italic "clean" systems. quick action !'
		);
		const truncated = extractSearchText('one two three four five six', { maxLength: 15 });
		assert.equal(truncated, 'one two three');
		assert.equal(extractSearchText(''), undefined);
	});
});
