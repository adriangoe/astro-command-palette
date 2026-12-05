import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PKG_ROOT, 'dist');

describe('compiled dist/ package artifacts', () => {
	it('emits every package.json export target without .ts specifiers or CSP violations', async () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
		const helpers = await import('../dist/helpers.js');
		const client = await import('../dist/client/api.js');
		const search = await import('../dist/client/search.js');
		const url = await import('../dist/client/url.js');

		assert.equal(typeof helpers.discoverPages, 'function');
		assert.equal(typeof helpers.itemsFromPaths, 'function');
		assert.equal(typeof helpers.extractSearchText, 'function');
		assert.equal(typeof client.openCommandPalette, 'function');
		assert.equal(typeof client.onPaletteAction, 'function');
		assert.equal(typeof search.filterCommands, 'function');
		assert.equal(typeof url.resolveAppHref, 'function');
		assert.equal(typeof url.isCurrentPageLink, 'function');

		// Verify every package.json export target exists
		const exportPaths = new Set();
		for (const target of Object.values(pkg.exports)) {
			if (typeof target === 'string') {
				exportPaths.add(target);
			} else if (target && typeof target === 'object') {
				for (const sub of Object.values(target)) {
					if (typeof sub === 'string') exportPaths.add(sub);
				}
			}
		}

		for (const rel of exportPaths) {
			const abs = path.resolve(PKG_ROOT, rel);
			assert.ok(fs.existsSync(abs), `Missing package.json export target: ${rel}`);
		}

		const requiredFiles = [
			'index.js',
			'index.d.ts',
			'helpers.js',
			'helpers.d.ts',
			'types.js',
			'types.d.ts',
			'client/api.js',
			'client/api.d.ts',
			'client/controller.js',
			'client/controller.d.ts',
			'client/search.js',
			'client/search.d.ts',
			'client/url.js',
			'client/url.d.ts',
			'components/CommandPalette.astro',
			'components/CommandTrigger.astro',
			'components/CommandView.astro',
		];

		for (const rel of requiredFiles) {
			const abs = path.join(DIST_DIR, rel);
			assert.ok(fs.existsSync(abs), `Expected built artifact ${rel}`);
			const content = fs.readFileSync(abs, 'utf8');
			assert.equal(
				/from\s+['"]\.\.?\/[^'"]+?\.ts['"]/.test(content),
				false,
				`Unexpected raw .ts import specifier in dist/${rel}`
			);
			if (rel.endsWith('.js')) {
				assert.equal(
					/\.style\.|\.style\[|innerHTML|outerHTML|insertAdjacentHTML/.test(content),
					false,
					`Strict CSP sink found in dist/${rel}`
				);
			}
			if (rel.endsWith('.astro')) {
				assert.equal(
					/\bstyle=/.test(content),
					false,
					`Inline style attribute found in dist/${rel}`
				);
			}
			if (rel === 'components/CommandPalette.astro' || rel === 'components/CommandTrigger.astro') {
				assert.ok(
					/\bdata-nosnippet\b/.test(content),
					`Expected data-nosnippet attribute in dist/${rel}`
				);
			}
			if (rel === 'components/CommandPalette.astro') {
				assert.equal(
					/<label\b[^>]*class="acp-sr-only"/.test(content),
					false,
					'Expected combobox to use aria-label instead of an sr-only <label> text node'
				);
			}
			if (rel === 'components/CommandView.astro') {
				assert.ok(
					/<template\b[^>]*data-acp-view-template/.test(content),
					'Expected CommandView.astro to wrap view markup in an inert <template data-acp-view-template>'
				);
			}
		}
	});
});
