import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
	ACP_EVENTS,
	DEFAULT_PALETTE_ID,
	closeCommandPalette,
	onPaletteAction,
	onPaletteViewClose,
	onPaletteViewOpen,
	openCommandPalette,
	showToast,
} from '../dist/client/api.js';

describe('client API event helpers', () => {
	let origDocument;
	let origCustomEvent;

	beforeEach(() => {
		origDocument = globalThis.document;
		origCustomEvent = globalThis.CustomEvent;
		const target = new EventTarget();
		globalThis.document = target;
		if (typeof globalThis.CustomEvent === 'undefined') {
			globalThis.CustomEvent = class CustomEvent extends Event {
				constructor(type, init = {}) {
					super(type, init);
					this.detail = init.detail;
				}
			};
		}
	});

	afterEach(() => {
		globalThis.document = origDocument;
		globalThis.CustomEvent = origCustomEvent;
	});

	it('dispatches open, close, and toast request events with default or custom paletteId', () => {
		const seen = [];
		globalThis.document.addEventListener(ACP_EVENTS.REQUEST_OPEN, (e) => seen.push(['open', e.detail]));
		globalThis.document.addEventListener(ACP_EVENTS.REQUEST_CLOSE, (e) => seen.push(['close', e.detail]));
		globalThis.document.addEventListener(ACP_EVENTS.REQUEST_TOAST, (e) => seen.push(['toast', e.detail]));

		openCommandPalette({ query: '/whoami' });
		closeCommandPalette('custom-palette');
		showToast('Dark theme active', { silent: true, durationMs: 1500 });

		assert.deepEqual(seen, [
			['open', { paletteId: DEFAULT_PALETTE_ID, query: '/whoami', viewId: undefined }],
			['close', { paletteId: 'custom-palette' }],
			[
				'toast',
				{
					paletteId: DEFAULT_PALETTE_ID,
					message: 'Dark theme active',
					durationMs: 1500,
					silent: true,
				},
			],
		]);
	});

	it('scopes action and view listeners by paletteId, supports preventDefault, and unsubscribes cleanly', () => {
		const actions = [];
		const views = [];

		const unsubAction = onPaletteAction((detail, event) => {
			actions.push(detail);
			if (detail.id === 'keep-open') event.preventDefault();
		}, 'p1');

		const unsubOpen = onPaletteViewOpen((detail) => views.push(['open', detail.viewId]), 'p1');
		const unsubClose = onPaletteViewClose((detail) => views.push(['close', detail.viewId]), 'p1');

		// Different paletteId should be ignored
		globalThis.document.dispatchEvent(
			new CustomEvent(ACP_EVENTS.ACTION, {
				detail: { paletteId: 'p2', id: 'other', item: {} },
				cancelable: true,
			})
		);
		assert.equal(actions.length, 0);

		// Matching paletteId fires and supports preventDefault
		const evt = new CustomEvent(ACP_EVENTS.ACTION, {
			detail: { paletteId: 'p1', id: 'keep-open', item: {}, matchedAlias: 'dark' },
			cancelable: true,
		});
		globalThis.document.dispatchEvent(evt);
		assert.equal(evt.defaultPrevented, true);
		assert.equal(actions.length, 1);
		assert.equal(actions[0].matchedAlias, 'dark');

		globalThis.document.dispatchEvent(
			new CustomEvent(ACP_EVENTS.VIEW_OPEN, { detail: { paletteId: 'p1', viewId: 'route', view: {} } })
		);
		globalThis.document.dispatchEvent(
			new CustomEvent(ACP_EVENTS.VIEW_CLOSE, { detail: { paletteId: 'p1', viewId: 'route', view: {} } })
		);
		assert.deepEqual(views, [
			['open', 'route'],
			['close', 'route'],
		]);

		// Unsubscribe stops further delivery
		unsubAction();
		unsubOpen();
		unsubClose();
		globalThis.document.dispatchEvent(
			new CustomEvent(ACP_EVENTS.ACTION, { detail: { paletteId: 'p1', id: 'after', item: {} } })
		);
		assert.equal(actions.length, 1);
	});
});
