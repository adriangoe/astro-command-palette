import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getSamePageMatch, isCurrentPageLink, resolveAppHref } from '../dist/client/url.js';

const BASE = 'https://example.com/experience';

describe('resolveAppHref', () => {
	it('allows safe protocols and resolves internal basePrefix cleanly', () => {
		assert.equal(resolveAppHref('/about', false, '', BASE), '/about');
		assert.equal(resolveAppHref('/about', false, '/docs', BASE), '/docs/about');
		assert.equal(resolveAppHref('/docs/about', false, '/docs', BASE), '/docs/about');
		assert.equal(resolveAppHref('#section', false, '/docs', BASE), '#section');
		assert.equal(resolveAppHref('mailto:hello@example.com', false, '/docs', BASE), 'mailto:hello@example.com');
		assert.equal(resolveAppHref('tel:+15551234567', false, '', BASE), 'tel:+15551234567');
		assert.equal(resolveAppHref('https://github.com/example', true, '/docs', BASE), 'https://github.com/example');
	});

	it('rejects dangerous protocols, blank strings, and internal protocol-relative URLs', () => {
		assert.equal(resolveAppHref('', false, '', BASE), null);
		assert.equal(resolveAppHref('   ', false, '', BASE), null);
		assert.equal(resolveAppHref('javascript:alert(1)', false, '', BASE), null);
		assert.equal(resolveAppHref('  JaVaScRiPt:alert(1)', true, '', BASE), null);
		assert.equal(resolveAppHref('data:text/html,<script>alert(1)</script>', false, '', BASE), null);
		assert.equal(resolveAppHref('vbscript:msgbox(1)', false, '', BASE), null);
		assert.equal(resolveAppHref('//evil.example/phish', false, '', BASE), null);
	});
});

describe('getSamePageMatch & isCurrentPageLink', () => {
	it('distinguishes same-page hashes, same-page top links, query differences, and other routes', () => {
		assert.deepEqual(getSamePageMatch('/experience#role-1', BASE), { kind: 'hash', hash: '#role-1' });
		assert.deepEqual(getSamePageMatch('/experience/#role-1', BASE), { kind: 'hash', hash: '#role-1' });
		assert.deepEqual(getSamePageMatch('/experience', BASE), { kind: 'top' });
		assert.deepEqual(getSamePageMatch('/experience/', BASE), { kind: 'top' });
		assert.equal(getSamePageMatch('/experience?print=1', BASE), null);
		assert.equal(getSamePageMatch('/publications', BASE), null);
		assert.equal(getSamePageMatch('https://other.example/experience', BASE), null);
	});

	it('marks only the active route itself (without hash or query) as current', () => {
		assert.equal(isCurrentPageLink('/experience', 'https://example.com/experience#role-1'), true);
		assert.equal(isCurrentPageLink('/experience/', 'https://example.com/experience'), true);
		assert.equal(isCurrentPageLink('/', 'https://example.com/'), true);
		assert.equal(isCurrentPageLink('/experience#role-1', 'https://example.com/experience#role-1'), false);
		assert.equal(isCurrentPageLink('/experience?print=1', 'https://example.com/experience'), false);
		assert.equal(isCurrentPageLink('/publications', 'https://example.com/experience'), false);
		assert.equal(isCurrentPageLink('https://other.example/experience', BASE), false);
	});
});
