import { ACP_EVENTS, DEFAULT_PALETTE_ID } from './api.js';
import { filterCommands } from './search.js';
import type { SearchResult } from './search.js';
import { getSamePageMatch, isCurrentPageLink, resolveAppHref } from './url.js';
import type {
	CommandItem,
	PaletteActionDetail,
	PaletteOpenOptions,
	PaletteToastOptions,
	PaletteViewDetail,
	SlashKeyMode,
} from '../types.js';

const TOAST_DEFAULT_MS = 2200;
const TOAST_COPY_FALLBACK_MS = 4500;
const TOAST_EXIT_MS = 180;
const ANNOUNCE_DEBOUNCE_MS = 250;

function isApplePlatform(): boolean {
	if (typeof navigator === 'undefined') return true;
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
	return /mac|iphone|ipad|ipod/i.test(platform);
}

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isImeEvent(event: KeyboardEvent): boolean {
	return event.isComposing || event.keyCode === 229;
}

function parseSlashKeyMode(raw: string | undefined): SlashKeyMode {
	if (raw === 'slash') return 'slash';
	if (raw === 'search') return 'search';
	return false;
}

function computeKeyShortcuts(shortcutsEnabled: boolean, slashKeyMode: SlashKeyMode): string | null {
	if (!shortcutsEnabled) return null;
	return slashKeyMode === false ? 'Meta+K Control+K' : 'Meta+K Control+K /';
}

function parseCommandIndex(root: HTMLElement): CommandItem[] {
	const scriptEl = root.querySelector<HTMLScriptElement>('script[data-acp-index]');
	if (!scriptEl?.textContent) return [];
	try {
		const parsed = JSON.parse(scriptEl.textContent);
		return Array.isArray(parsed) ? (parsed as CommandItem[]) : [];
	} catch {
		return [];
	}
}

function syncTriggers(
	paletteId: string,
	platform: 'apple' | 'other',
	keyShortcuts: string | null
): void {
	document.querySelectorAll<HTMLElement>('[data-acp-trigger]').forEach((trigger) => {
		const targetId = trigger.dataset.acpTrigger || DEFAULT_PALETTE_ID;
		if (targetId !== paletteId) return;
		trigger.dataset.acpPlatform = platform;
		if (keyShortcuts) {
			trigger.setAttribute('aria-keyshortcuts', keyShortcuts);
		} else {
			trigger.removeAttribute('aria-keyshortcuts');
		}
	});
}

function detectBasePrefix(root: HTMLElement): string {
	if (root.dataset.acpBase !== undefined) {
		const declared = root.dataset.acpBase.trim().replace(/\/+$/, '');
		return declared.startsWith('/') ? declared : '';
	}
	return '';
}

async function copyTextWithFallback(text: string): Promise<boolean> {
	if (typeof navigator.clipboard?.writeText === 'function') {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fall through to execCommand fallback (e.g. non-HTTPS LAN preview)
		}
	}
	if (typeof document.execCommand !== 'function') return false;
	const textarea = document.createElement('textarea');
	textarea.className = 'acp-sr-only';
	textarea.value = text;
	textarea.setAttribute('readonly', '');
	document.body.appendChild(textarea);
	textarea.select();
	let copied = false;
	try {
		copied = document.execCommand('copy');
	} catch {
		copied = false;
	}
	textarea.remove();
	return copied;
}

function scrollToPageTop(): void {
	if (window.location.hash) {
		try {
			window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
		} catch {
			// Ignore in sandboxed iframe contexts where replaceState is disallowed
		}
	}
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	window.scrollTo({
		top: 0,
		behavior: reducedMotion ? 'auto' : 'smooth',
	});
}

function scrollToSamePageHash(hash: string): void {
	let targetId: string;
	try {
		targetId = decodeURIComponent(hash.slice(1));
	} catch {
		targetId = hash.slice(1);
	}

	if (window.location.hash !== hash) {
		window.location.hash = hash;
	}

	const targetEl = targetId ? document.getElementById(targetId) : null;
	if (targetEl) {
		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		targetEl.scrollIntoView({
			behavior: reducedMotion ? 'auto' : 'smooth',
			block: 'start',
		});

		const hadTabIndex = targetEl.hasAttribute('tabindex');
		if (!hadTabIndex) {
			targetEl.setAttribute('tabindex', '-1');
			targetEl.addEventListener(
				'blur',
				() => {
					targetEl.removeAttribute('tabindex');
				},
				{ once: true }
			);
		}
		targetEl.focus({ preventScroll: true });
	}
}

/**
 * Initializes a single `<CommandPalette>` root element. Idempotent and safe under
 * both standard MPA navigation and Astro View Transitions (`astro:page-load`).
 */
export function initCommandPalette(root: HTMLElement): () => void {
	if (root.dataset.acpInitialized === 'true') {
		return () => {};
	}

	const dialogEl = root.querySelector<HTMLDialogElement>('[data-acp-dialog]');
	const inputEl = root.querySelector<HTMLInputElement>('[data-acp-input]');
	const listWrapEl = root.querySelector<HTMLElement>('[data-acp-list-wrap]');
	const listboxEl = root.querySelector<HTMLElement>('[data-acp-listbox]');
	const statusElFound = root.querySelector<HTMLElement>('[data-acp-status]');

	if (!dialogEl || !inputEl || !listWrapEl || !listboxEl || !statusElFound) {
		return () => {};
	}

	const dialog: HTMLDialogElement = dialogEl;
	const input: HTMLInputElement = inputEl;
	const listWrap: HTMLElement = listWrapEl;
	const listbox: HTMLElement = listboxEl;
	const statusEl: HTMLElement = statusElFound;
	const clearBtn = root.querySelector<HTMLButtonElement>('[data-acp-clear]');
	const searchWrap = root.querySelector<HTMLElement>('[data-acp-search-wrap]');
	const emptyEl = root.querySelector<HTMLElement>('[data-acp-empty]');
	const viewsWrap = root.querySelector<HTMLElement>('[data-acp-views]');
	const toastEl = root.querySelector<HTMLElement>('[data-acp-toast]');
	const toastSrEl = root.querySelector<HTMLElement>('[data-acp-toast-sr]');

	root.dataset.acpInitialized = 'true';

	const paletteId = root.dataset.acpPalette || DEFAULT_PALETTE_ID;
	const shortcutsEnabled = root.dataset.acpShortcuts !== 'false';
	const slashKeyMode = parseSlashKeyMode(root.dataset.acpSlashKey);
	const showBrowse = root.dataset.acpShowBrowse !== 'false';
	const keyShortcuts = computeKeyShortcuts(shortcutsEnabled, slashKeyMode);
	const emptyMessage = root.dataset.acpEmptyMessage || 'No results.';
	const slashEmptyMessage = root.dataset.acpSlashEmptyMessage || 'No matching commands.';
	const items = parseCommandIndex(root);
	const basePrefix = detectBasePrefix(root);
	const platform: 'apple' | 'other' = isApplePlatform() ? 'apple' : 'other';

	syncTriggers(paletteId, platform, keyShortcuts);

	const views = new Map<string, HTMLElement>();
	const pendingViews = new Map<string, HTMLElement>();
	if (viewsWrap) {
		viewsWrap.querySelectorAll<HTMLElement>('[data-acp-view]').forEach((view) => {
			const id = view.dataset.acpView;
			if (id) {
				views.set(id, view);
				view.hidden = true;
			}
		});
		viewsWrap
			.querySelectorAll<HTMLTemplateElement>('template[data-acp-view-template]')
			.forEach((tpl) => {
				tpl.content.querySelectorAll<HTMLScriptElement>('script[src]').forEach((inertScript) => {
					const src = inertScript.getAttribute('src');
					if (!src) return;
					const activeScript = document.createElement('script');
					if (inertScript.type) activeScript.type = inertScript.type;
					activeScript.src = src;
					inertScript.remove();
					viewsWrap.appendChild(activeScript);
				});
				tpl.content.querySelectorAll<HTMLElement>('[data-acp-view]').forEach((view) => {
					const id = view.dataset.acpView ?? tpl.dataset.acpViewTemplate;
					if (id && !views.has(id) && !pendingViews.has(id)) {
						pendingViews.set(id, view);
					}
				});
			});
	}

	const abortController = new AbortController();
	const { signal } = abortController;

	let renderedResults: SearchResult[] = [];
	let optionEls: HTMLElement[] = [];
	let activeIndex = -1;
	let activeViewId: string | null = null;
	let activeViewItem: CommandItem | undefined;
	let openedViewFromSlash = false;
	let isDialogOpen = false;
	let previousFocus: HTMLElement | null = null;
	let pointerDownOnBackdrop = false;
	let lastPointerX = -1;
	let lastPointerY = -1;
	let toastHideTimer: number | undefined;
	let toastCleanupTimer: number | undefined;
	let toastHideDurationMs = TOAST_DEFAULT_MS;
	let announceTimer: number | undefined;
	let pendingCloseTimer: number | undefined;

	function clearAnnounceTimer(): void {
		if (announceTimer !== undefined) {
			window.clearTimeout(announceTimer);
			announceTimer = undefined;
		}
	}

	function clearPendingCloseTimer(): void {
		if (pendingCloseTimer !== undefined) {
			window.clearTimeout(pendingCloseTimer);
			pendingCloseTimer = undefined;
		}
	}

	function clearToastTimers(): void {
		if (toastHideTimer !== undefined) {
			window.clearTimeout(toastHideTimer);
			toastHideTimer = undefined;
		}
		if (toastCleanupTimer !== undefined) {
			window.clearTimeout(toastCleanupTimer);
			toastCleanupTimer = undefined;
		}
	}

	function announceNow(message: string): void {
		clearAnnounceTimer();
		statusEl.textContent = message;
	}

	function scheduleAnnounce(message: string): void {
		clearAnnounceTimer();
		announceTimer = window.setTimeout(() => {
			announceTimer = undefined;
			if (dialog.open) {
				statusEl.textContent = message;
			}
		}, ANNOUNCE_DEBOUNCE_MS);
	}

	function syncExpandedState(): void {
		const expanded = dialog.open && !activeViewId && renderedResults.length > 0;
		input.setAttribute('aria-expanded', String(expanded));
	}

	function hideToastPopover(): void {
		if (!toastEl) return;
		if (typeof toastEl.hidePopover === 'function') {
			try {
				toastEl.hidePopover();
			} catch {
				// Popover already closed or unsupported
			}
		}
		toastEl.hidden = true;
		toastEl.dataset.visible = 'false';
		toastEl.dataset.selectable = 'false';
		toastEl.setAttribute('aria-hidden', 'true');
		toastEl.removeAttribute('tabindex');
	}

	function scheduleToastDismiss(durationMs: number): void {
		if (!toastEl) return;
		clearToastTimers();
		toastHideTimer = window.setTimeout(() => {
			toastHideTimer = undefined;
			toastEl.dataset.visible = 'false';
			const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			toastCleanupTimer = window.setTimeout(
				() => {
					toastCleanupTimer = undefined;
					if (toastEl.dataset.visible !== 'true') {
						hideToastPopover();
					}
				},
				reducedMotion ? 0 : TOAST_EXIT_MS
			);
		}, durationMs);
	}

	function displayToast(
		message: string,
		options: {
			durationMs?: number;
			selectable?: boolean;
			copyValue?: string;
			silent?: boolean;
		} = {}
	): void {
		if (!message) return;
		const { durationMs = TOAST_DEFAULT_MS, selectable = false, copyValue, silent = false } = options;
		const safeDuration =
			typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
				? durationMs
				: TOAST_DEFAULT_MS;

		if (dialog.open) {
			announceNow(message);
		}
		if (toastSrEl) {
			toastSrEl.textContent = '';
			window.requestAnimationFrame(() => {
				if (!dialog.open && toastSrEl.isConnected) {
					toastSrEl.textContent = message;
				}
			});
		}

		if (silent || !toastEl) return;
		clearToastTimers();
		toastHideDurationMs = safeDuration;

		if (copyValue) {
			toastEl.replaceChildren();
			const prefix = document.createElement('span');
			prefix.className = 'acp-toast-prefix';
			prefix.textContent = 'Copy failed: ';
			const value = document.createElement('span');
			value.className = 'acp-toast-value';
			value.textContent = copyValue;
			toastEl.appendChild(prefix);
			toastEl.appendChild(value);
		} else {
			toastEl.textContent = message;
		}

		const isSelectable = selectable || Boolean(copyValue);
		toastEl.dataset.selectable = isSelectable ? 'true' : 'false';
		if (isSelectable) {
			toastEl.removeAttribute('aria-hidden');
			toastEl.tabIndex = 0;
		} else {
			toastEl.setAttribute('aria-hidden', 'true');
			toastEl.removeAttribute('tabindex');
		}

		toastEl.hidden = false;
		if (typeof toastEl.showPopover === 'function') {
			try {
				if (toastEl.matches(':popover-open') && typeof toastEl.hidePopover === 'function') {
					toastEl.hidePopover();
				}
				toastEl.showPopover();
			} catch {
				// Popover unsupported or disconnected
			}
		}
		void toastEl.offsetHeight;
		toastEl.dataset.visible = 'true';
		scheduleToastDismiss(safeDuration);
	}

	function updateClearButton(): void {
		if (!clearBtn) return;
		if (input.value.length > 0) {
			clearBtn.dataset.mode = 'clear';
			clearBtn.setAttribute('aria-label', 'Clear search');
		} else {
			clearBtn.dataset.mode = 'close';
			clearBtn.setAttribute('aria-label', 'Close command palette');
		}
	}

	function setActiveIndex(nextIndex: number, options: { scroll?: boolean } = {}): void {
		if (optionEls.length === 0) {
			activeIndex = -1;
			input.removeAttribute('aria-activedescendant');
			return;
		}

		const bounded = ((nextIndex % optionEls.length) + optionEls.length) % optionEls.length;
		if (activeIndex >= 0 && activeIndex !== bounded && optionEls[activeIndex]) {
			optionEls[activeIndex].setAttribute('aria-selected', 'false');
			optionEls[activeIndex].dataset.active = 'false';
		}

		activeIndex = bounded;
		const activeEl = optionEls[bounded];
		if (activeEl) {
			activeEl.setAttribute('aria-selected', 'true');
			activeEl.dataset.active = 'true';
			input.setAttribute('aria-activedescendant', activeEl.id);
			if (options.scroll !== false) {
				activeEl.scrollIntoView({ block: 'nearest' });
			}
		}
	}

	function buildOptionElement(
		result: SearchResult,
		flatIndex: number,
		mode: 'browse' | 'search' | 'slash'
	): HTMLElement {
		const { item, matchedSlash } = result;
		const resolvedHref =
			item.kind === 'link' && item.href
				? resolveAppHref(item.href, Boolean(item.external), basePrefix)
				: null;
		const isLink = resolvedHref !== null;
		const option = document.createElement(isLink ? 'a' : 'div');
		option.className = 'acp-item';
		option.id = `${paletteId}-opt-${flatIndex}`;
		option.setAttribute('role', 'option');
		option.setAttribute('aria-selected', 'false');
		option.dataset.active = 'false';
		option.dataset.index = String(flatIndex);

		const isCurrent = isLink && !item.external && isCurrentPageLink(resolvedHref);

		if (isLink && option instanceof HTMLAnchorElement) {
			option.href = resolvedHref;
			option.tabIndex = -1;
			if (item.external) {
				option.target = '_blank';
				option.rel = 'noopener noreferrer';
			}
			if (isCurrent) {
				option.setAttribute('aria-current', 'page');
			}
		}

		const main = document.createElement('div');
		main.className = 'acp-item-main';

		const titleRow = document.createElement('div');
		titleRow.className = 'acp-item-title-row';

		if (mode === 'slash' && matchedSlash) {
			const slashCmd = document.createElement('span');
			slashCmd.className = 'acp-slash-cmd';
			slashCmd.textContent = `/${matchedSlash}`;
			titleRow.appendChild(slashCmd);

			const srSep = document.createElement('span');
			srSep.className = 'acp-sr-only';
			srSep.textContent = ', ';
			titleRow.appendChild(srSep);
		}

		const labelEl = document.createElement('span');
		labelEl.className =
			mode === 'slash' ? 'acp-item-label acp-item-label-slash' : 'acp-item-label';
		labelEl.textContent = item.label;
		titleRow.appendChild(labelEl);

		main.appendChild(titleRow);

		if (item.subtitle && mode !== 'slash') {
			const subSep = document.createElement('span');
			subSep.className = 'acp-sr-only';
			subSep.textContent = ', ';
			main.appendChild(subSep);

			const subEl = document.createElement('span');
			subEl.className = 'acp-item-subtitle';
			subEl.textContent = item.subtitle;
			main.appendChild(subEl);
		}

		option.appendChild(main);

		const metaText = isCurrent
			? 'current'
			: item.hint
				? item.hint
				: item.external
					? '↗'
					: mode === 'search'
						? item.group.toLowerCase()
						: undefined;

		if (metaText) {
			const isDecorativeMeta = isCurrent || (!item.hint && Boolean(item.external));
			if (!isDecorativeMeta) {
				const metaSep = document.createElement('span');
				metaSep.className = 'acp-sr-only';
				metaSep.textContent = ', ';
				option.appendChild(metaSep);
			}
			const metaEl = document.createElement('span');
			metaEl.className = 'acp-item-meta';
			if (isDecorativeMeta) {
				metaEl.setAttribute('aria-hidden', 'true');
			}
			metaEl.textContent = metaText;
			option.appendChild(metaEl);
		}

		if (isLink && item.external) {
			const extSr = document.createElement('span');
			extSr.className = 'acp-sr-only';
			extSr.textContent = ' (opens in new tab)';
			option.appendChild(extSr);
		}

		return option;
	}

	function renderList(): void {
		const query = input.value;
		const { mode, results } = filterCommands(items, query, { showBrowse });
		renderedResults = results;
		optionEls = [];
		activeIndex = -1;
		dialog.dataset.queryMode = mode;

		updateClearButton();
		listbox.replaceChildren();
		listWrap.scrollTop = 0;

		// Prompt-only state: no browse items to show when input is empty
		if (mode === 'browse' && results.length === 0) {
			listWrap.hidden = true;
			listbox.hidden = true;
			if (emptyEl) {
				emptyEl.hidden = true;
				emptyEl.textContent = '';
			}
			dialog.dataset.emptyBar = 'true';
			setActiveIndex(-1);
			syncExpandedState();
			announceNow('');
			return;
		}

		dialog.dataset.emptyBar = 'false';
		if (!activeViewId) {
			listWrap.hidden = false;
		}

		if (results.length === 0) {
			const message = mode === 'slash' ? slashEmptyMessage : emptyMessage;
			listbox.hidden = true;
			if (emptyEl) {
				emptyEl.textContent = message;
				emptyEl.hidden = false;
			}
			setActiveIndex(-1);
			syncExpandedState();
			scheduleAnnounce(message);
			return;
		}

		listbox.hidden = false;
		if (emptyEl) {
			emptyEl.hidden = true;
			emptyEl.textContent = '';
		}

		const fragment = document.createDocumentFragment();
		const grouped = new Map<string, SearchResult[]>();
		if (mode === 'browse') {
			for (const res of results) {
				const bucket = grouped.get(res.item.group);
				if (bucket) {
					bucket.push(res);
				} else {
					grouped.set(res.item.group, [res]);
				}
			}
		}

		if (mode === 'browse' && grouped.size > 1) {
			let flatIndex = 0;
			let groupIdx = 0;
			grouped.forEach((groupResults, groupName) => {
				const groupEl = document.createElement('div');
				groupEl.className = 'acp-group';
				groupEl.setAttribute('role', 'group');
				const labelId = `${paletteId}-group-${groupIdx++}`;
				groupEl.setAttribute('aria-labelledby', labelId);

				const heading = document.createElement('div');
				heading.className = 'acp-group-label';
				heading.setAttribute('role', 'presentation');
				heading.id = labelId;
				heading.textContent = groupName;
				groupEl.appendChild(heading);

				for (const res of groupResults) {
					const optEl = buildOptionElement(res, flatIndex, mode);
					optionEls.push(optEl);
					groupEl.appendChild(optEl);
					flatIndex += 1;
				}
				fragment.appendChild(groupEl);
			});
		} else {
			results.forEach((res, idx) => {
				const optEl = buildOptionElement(res, idx, mode);
				optionEls.push(optEl);
				fragment.appendChild(optEl);
			});
		}

		listbox.appendChild(fragment);
		setActiveIndex(0, { scroll: false });
		syncExpandedState();

		if (query.trim()) {
			const countLabel = results.length === 1 ? '1 result' : `${results.length} results`;
			scheduleAnnounce(countLabel);
		} else {
			announceNow('');
		}
	}

	function exitView(options: { refocusInput?: boolean } = {}): void {
		if (!activeViewId) return;
		const closingId = activeViewId;
		const closingItem = activeViewItem;
		const closingView = views.get(closingId);
		const wasFromSlash = openedViewFromSlash;
		activeViewId = null;
		activeViewItem = undefined;
		openedViewFromSlash = false;

		if (closingView) {
			closingView.hidden = true;
			const detail: PaletteViewDetail = {
				paletteId,
				viewId: closingId,
				view: closingView,
				item: closingItem,
			};
			document.dispatchEvent(new CustomEvent<PaletteViewDetail>(ACP_EVENTS.VIEW_CLOSE, { detail }));
		}

		if (viewsWrap) viewsWrap.hidden = true;
		if (searchWrap) searchWrap.hidden = false;
		dialog.dataset.mode = 'list';

		if (options.refocusInput && wasFromSlash && input.value.trim() !== '/') {
			input.value = '/';
			renderList();
		} else {
			listWrap.hidden = dialog.dataset.emptyBar === 'true';
			announceNow('');
			syncExpandedState();
		}

		if (options.refocusInput) {
			input.focus();
			const len = input.value.length;
			if (len > 0) {
				input.setSelectionRange(len, len);
			}
		}
	}

	function resolveView(viewId: string): HTMLElement | undefined {
		const mounted = views.get(viewId);
		if (mounted) return mounted;
		const pending = pendingViews.get(viewId);
		if (!pending || !viewsWrap) return undefined;
		pendingViews.delete(viewId);
		pending.hidden = true;
		viewsWrap.appendChild(pending);
		views.set(viewId, pending);
		return pending;
	}

	function enterView(viewId: string, item?: CommandItem): boolean {
		const targetView = resolveView(viewId);
		if (!targetView || !viewsWrap) return false;

		if (activeViewId === viewId) {
			return true;
		}
		if (activeViewId) {
			exitView();
		}

		const resolvedItem =
			item ??
			items.find((candidate) => candidate.kind === 'view' && (candidate.viewId ?? candidate.id) === viewId);

		openedViewFromSlash = input.value.trim().startsWith('/');
		activeViewId = viewId;
		activeViewItem = resolvedItem;
		if (searchWrap) searchWrap.hidden = true;
		listWrap.hidden = true;
		viewsWrap.hidden = false;
		viewsWrap.scrollTop = 0;
		targetView.hidden = false;
		dialog.dataset.mode = 'view';
		syncExpandedState();

		const detail: PaletteViewDetail = {
			paletteId,
			viewId,
			view: targetView,
			item: resolvedItem,
		};
		document.dispatchEvent(new CustomEvent<PaletteViewDetail>(ACP_EVENTS.VIEW_OPEN, { detail }));

		const focusTarget =
			targetView.querySelector<HTMLElement>('[data-acp-autofocus]') ??
			targetView.querySelector<HTMLElement>('[data-acp-view-back]') ??
			targetView;
		focusTarget.focus();

		const viewTitle = targetView.dataset.acpViewTitle || resolvedItem?.label || viewId;
		announceNow(`Opened ${viewTitle}`);
		return true;
	}

	function finalizeClose(restoreFocus: boolean): void {
		if (!isDialogOpen) return;
		isDialogOpen = false;
		clearPendingCloseTimer();
		clearAnnounceTimer();
		exitView();
		statusEl.textContent = '';
		input.removeAttribute('aria-activedescendant');
		syncExpandedState();

		const target = previousFocus;
		previousFocus = null;
		if (restoreFocus && target && target.isConnected) {
			target.focus();
		}
	}

	function close(options: { restoreFocus?: boolean } = {}): void {
		clearPendingCloseTimer();
		if (!dialog.open && !isDialogOpen) return;
		const shouldRestore = options.restoreFocus !== false;
		if (dialog.open) {
			try {
				dialog.close();
			} catch {
				// Ignore if dialog was detached mid-close
			}
		}
		finalizeClose(shouldRestore);
	}

	function scheduleClose(restoreFocus: boolean): void {
		clearPendingCloseTimer();
		pendingCloseTimer = window.setTimeout(() => {
			pendingCloseTimer = undefined;
			close({ restoreFocus });
		}, 0);
	}

	function open(options: { query?: string; viewId?: string } = {}): void {
		clearPendingCloseTimer();

		if (!dialog.open) {
			if (!dialog.isConnected) return;
			previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			exitView();
			input.value = options.query ?? '';
			dialog.dataset.mode = 'list';
			try {
				dialog.showModal();
			} catch {
				return;
			}
			isDialogOpen = true;
			renderList();
		} else if (typeof options.query === 'string') {
			exitView();
			input.value = options.query;
			renderList();
		} else if (!options.viewId && activeViewId) {
			exitView();
			renderList();
		}

		if (options.viewId) {
			if (enterView(options.viewId) || activeViewId) {
				return;
			}
		}

		input.focus({ preventScroll: true });
		const len = input.value.length;
		if (len > 0) {
			input.setSelectionRange(len, len);
		}
	}

	async function executeItem(
		result: SearchResult,
		optionEl?: HTMLElement | null,
		options: { newTab?: boolean } = {}
	): Promise<void> {
		const { item, matchedAlias } = result;

		if (item.kind === 'view') {
			const viewId = item.viewId ?? item.id;
			if (!enterView(viewId, item)) {
				displayToast(`View "${viewId}" is not available.`);
			}
			return;
		}

		if (item.kind === 'link') {
			if (optionEl instanceof HTMLAnchorElement) {
				if (options.newTab) {
					window.open(optionEl.href, '_blank', 'noopener,noreferrer');
					close({ restoreFocus: true });
					return;
				}
				optionEl.click();
			}
			return;
		}

		if (item.kind === 'copy') {
			const text = item.copyText ?? '';
			if (!text) {
				close();
				return;
			}
			const copyPromise = copyTextWithFallback(text);
			close();
			const ok = await copyPromise;
			if (ok) {
				displayToast(item.toastMessage ?? `Copied ${text}`);
			} else {
				displayToast(`Copy failed: ${text}`, {
					durationMs: TOAST_COPY_FALLBACK_MS,
					selectable: true,
					copyValue: text,
				});
			}
			return;
		}

		if (item.kind === 'action') {
			const detail: PaletteActionDetail = {
				paletteId,
				id: item.id,
				item,
				matchedAlias,
				query: input.value,
			};
			const actionEvent = new CustomEvent<PaletteActionDetail>(ACP_EVENTS.ACTION, {
				detail,
				cancelable: true,
			});
			document.dispatchEvent(actionEvent);

			if (!actionEvent.defaultPrevented) {
				close();
			}
			if (item.toastMessage) {
				displayToast(item.toastMessage);
			}
		}
	}

	function destroy(): void {
		close({ restoreFocus: false });
		clearToastTimers();
		hideToastPopover();
		abortController.abort();
		delete root.dataset.acpInitialized;
	}

	function onDoc<K extends keyof DocumentEventMap>(
		type: K,
		handler: (event: DocumentEventMap[K]) => void,
		options?: AddEventListenerOptions
	): void;
	function onDoc(
		type: string,
		handler: (event: Event) => void,
		options?: AddEventListenerOptions
	): void;
	function onDoc(
		type: string,
		handler: (event: Event) => void,
		options: AddEventListenerOptions = {}
	): void {
		document.addEventListener(
			type,
			(event: Event) => {
				if (!root.isConnected) {
					destroy();
					return;
				}
				handler(event);
			},
			{ ...options, signal }
		);
	}

	function onRequest<T extends { paletteId?: string }>(
		eventName: string,
		handler: (detail: T) => void
	): void {
		onDoc(eventName, (event: Event) => {
			if (!(event instanceof CustomEvent)) return;
			const raw = event.detail;
			const detail = (typeof raw === 'object' && raw !== null ? raw : {}) as T;
			const targetId = detail.paletteId ?? DEFAULT_PALETTE_ID;
			if (targetId !== paletteId) return;
			handler(detail);
		});
	}

	// Pause selectable copy-fallback toast dismissal while user hovers or focuses it
	if (toastEl) {
		const pauseToast = () => {
			if (toastEl.dataset.selectable === 'true') clearToastTimers();
		};
		const resumeToast = () => {
			if (toastEl.dataset.selectable === 'true' && toastEl.dataset.visible === 'true') {
				scheduleToastDismiss(toastHideDurationMs);
			}
		};
		toastEl.addEventListener('pointerenter', pauseToast, { signal });
		toastEl.addEventListener('focusin', pauseToast, { signal });
		toastEl.addEventListener('pointerleave', resumeToast, { signal });
		toastEl.addEventListener('focusout', resumeToast, { signal });
	}

	// Input filtering & keyboard navigation
	input.addEventListener(
		'input',
		() => {
			if (activeViewId) exitView();
			renderList();
		},
		{ signal }
	);

	input.addEventListener(
		'keydown',
		(event: KeyboardEvent) => {
			if (isImeEvent(event)) return;

			if (event.key === 'ArrowDown') {
				event.preventDefault();
				setActiveIndex(activeIndex + 1);
			} else if (event.key === 'ArrowUp') {
				event.preventDefault();
				setActiveIndex(activeIndex - 1);
			} else if (
				event.key === 'Home' &&
				!event.shiftKey &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				input.value.length === 0 &&
				renderedResults.length > 0
			) {
				event.preventDefault();
				setActiveIndex(0);
			} else if (
				event.key === 'End' &&
				!event.shiftKey &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				input.value.length === 0 &&
				renderedResults.length > 0
			) {
				event.preventDefault();
				setActiveIndex(renderedResults.length - 1);
			} else if (event.key === 'Enter') {
				event.preventDefault();
				if (activeIndex < 0 || activeIndex >= renderedResults.length) return;
				void executeItem(renderedResults[activeIndex], optionEls[activeIndex], {
					newTab: event.metaKey || event.ctrlKey,
				});
			}
		},
		{ signal }
	);

	if (clearBtn) {
		clearBtn.addEventListener(
			'click',
			() => {
				if (input.value.length > 0) {
					input.value = '';
					renderList();
					input.focus();
				} else {
					close();
				}
			},
			{ signal }
		);
	}

	// Pointer interactions inside the listbox
	listbox.addEventListener(
		'pointermove',
		(event: PointerEvent) => {
			if (event.pointerType === 'touch') return;
			if (event.clientX === lastPointerX && event.clientY === lastPointerY) return;
			lastPointerX = event.clientX;
			lastPointerY = event.clientY;

			const target =
				event.target instanceof Element ? event.target.closest<HTMLElement>('[role="option"]') : null;
			if (!target) return;
			const idx = Number(target.dataset.index);
			if (!Number.isNaN(idx) && idx !== activeIndex) {
				setActiveIndex(idx, { scroll: false });
			}
		},
		{ signal }
	);

	listbox.addEventListener(
		'auxclick',
		(event: MouseEvent) => {
			if (event.button !== 1) return;
			const target =
				event.target instanceof Element ? event.target.closest<HTMLElement>('[role="option"]') : null;
			if (target instanceof HTMLAnchorElement) {
				scheduleClose(true);
			}
		},
		{ signal }
	);

	listbox.addEventListener(
		'click',
		(event: MouseEvent) => {
			const target =
				event.target instanceof Element ? event.target.closest<HTMLElement>('[role="option"]') : null;
			if (!target) return;
			const idx = Number(target.dataset.index);
			if (Number.isNaN(idx) || idx < 0 || idx >= renderedResults.length) return;
			const result = renderedResults[idx];
			const { item } = result;

			if (item.kind === 'link' && target instanceof HTMLAnchorElement) {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
					scheduleClose(true);
					return;
				}
				const samePage = !item.external ? getSamePageMatch(target.href) : null;
				if (samePage?.kind === 'hash') {
					event.preventDefault();
					close({ restoreFocus: false });
					scrollToSamePageHash(samePage.hash);
					return;
				}
				if (samePage?.kind === 'top') {
					event.preventDefault();
					close({ restoreFocus: false });
					scrollToPageTop();
					return;
				}
				const restoreAfterLink = Boolean(item.external) || !/^https?:/i.test(target.href);
				scheduleClose(restoreAfterLink);
				return;
			}

			void executeItem(result, target);
		},
		{ signal }
	);

	// Sub-view back button
	if (viewsWrap) {
		viewsWrap.addEventListener(
			'click',
			(event: MouseEvent) => {
				const target =
					event.target instanceof Element ? event.target.closest('[data-acp-view-back]') : null;
				if (!target) return;
				exitView({ refocusInput: true });
			},
			{ signal }
		);
	}

	// Keep input focused when clicking gaps, padding, or cancelling option drags (without blocking scrollbar drag)
	dialog.addEventListener(
		'mousedown',
		(event: MouseEvent) => {
			if (activeViewId || event.target === dialog || event.target === input) return;
			if (event.target instanceof Element && event.target.closest('button')) return;
			if (event.target === listWrap && event.offsetX > listWrap.clientWidth) return;
			event.preventDefault();
		},
		{ signal }
	);

	dialog.addEventListener(
		'pointerup',
		() => {
			if (!dialog.open || activeViewId) return;
			if (document.activeElement !== input && document.activeElement !== clearBtn) {
				input.focus({ preventScroll: true });
			}
		},
		{ signal }
	);

	// Native dialog cancel fallback (e.g. CloseWatcher / Android back gesture)
	dialog.addEventListener(
		'cancel',
		(event: Event) => {
			event.preventDefault();
			if (activeViewId) {
				exitView({ refocusInput: true });
			} else {
				close();
			}
		},
		{ signal }
	);

	// Synchronize state if dialog closes via CloseWatcher, <form method="dialog">, or external code
	dialog.addEventListener(
		'close',
		() => {
			if (dialog.open) return;
			finalizeClose(true);
		},
		{ signal }
	);

	// Intercept Escape in document capture while open so focus drift to body never leaks Escape to page widgets
	onDoc(
		'keydown',
		(event: KeyboardEvent) => {
			if (!dialog.open || event.key !== 'Escape' || isImeEvent(event)) return;
			event.preventDefault();
			event.stopPropagation();
			if (activeViewId) {
				exitView({ refocusInput: true });
			} else {
				close();
			}
		},
		{ capture: true }
	);

	// Backdrop click dismissal (only if pointerdown also started on the backdrop)
	dialog.addEventListener(
		'pointerdown',
		(event: PointerEvent) => {
			pointerDownOnBackdrop = event.target === dialog;
		},
		{ signal }
	);

	dialog.addEventListener(
		'click',
		(event: MouseEvent) => {
			const wasBackdrop = pointerDownOnBackdrop;
			pointerDownOnBackdrop = false;
			if (wasBackdrop && event.target === dialog) {
				close();
			}
		},
		{ signal }
	);

	// Trigger buttons anywhere on the page
	onDoc('click', (event: MouseEvent) => {
		const target =
			event.target instanceof Element ? event.target.closest<HTMLElement>('[data-acp-trigger]') : null;
		if (!target) return;
		const targetPaletteId = target.dataset.acpTrigger || DEFAULT_PALETTE_ID;
		if (targetPaletteId !== paletteId) return;
		if (!(target instanceof HTMLButtonElement)) {
			event.preventDefault();
		}
		if (dialog.open) {
			close();
		} else {
			open();
		}
	});

	// Global keyboard shortcuts
	if (shortcutsEnabled) {
		onDoc('keydown', (event: KeyboardEvent) => {
			if (event.defaultPrevented || isImeEvent(event)) return;

			const isK = event.key.toLowerCase() === 'k';
			if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && isK) {
				if (dialog.open) {
					event.preventDefault();
					close();
				} else if (!document.querySelector('dialog[open]')) {
					event.preventDefault();
					open();
				}
				return;
			}

			if (
				slashKeyMode !== false &&
				event.key === '/' &&
				!event.metaKey &&
				!event.ctrlKey &&
				!event.altKey &&
				!dialog.open &&
				!document.querySelector('dialog[open]') &&
				!isEditableElement(event.target)
			) {
				event.preventDefault();
				open({ query: slashKeyMode === 'slash' ? '/' : '' });
			}
		});
	}

	// Programmatic CustomEvent controls
	onRequest<PaletteOpenOptions>(ACP_EVENTS.REQUEST_OPEN, (detail) => {
		open({ query: detail.query, viewId: detail.viewId });
	});

	onRequest<{ paletteId?: string }>(ACP_EVENTS.REQUEST_CLOSE, () => {
		close();
	});

	onRequest<PaletteToastOptions & { message?: string }>(ACP_EVENTS.REQUEST_TOAST, (detail) => {
		if (typeof detail.message === 'string') {
			displayToast(detail.message, {
				durationMs: detail.durationMs,
				silent: detail.silent,
			});
		}
	});

	onDoc(
		'astro:before-swap',
		() => {
			destroy();
		},
		{ once: true }
	);

	return destroy;
}

export function initAllCommandPalettes(): void {
	document.querySelectorAll<HTMLElement>('[data-acp-palette]').forEach((root) => {
		initCommandPalette(root);
	});
}
