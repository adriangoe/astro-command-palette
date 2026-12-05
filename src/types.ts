export type CommandKind = 'link' | 'copy' | 'action' | 'view';

export type SlashKeyMode = 'search' | 'slash' | false;

export interface CommandItem {
	/** Stable unique identifier (also used for DOM ids, action ids, or default view ids). */
	id: string;
	/** Primary display label shown in the palette list. */
	label: string;
	/** Optional secondary line (e.g. organization, venue, email, domain). */
	subtitle?: string;
	/** Section group heading (e.g. "Pages", "Posts", "Actions"). */
	group: string;
	/** Optional plain-text body prose indexed for word-boundary search. */
	body?: string;
	/** Additional invisible terms indexed by search. */
	keywords?: string[];
	/**
	 * Execution behavior when selected:
	 * - 'link': navigates to `href` (or opens a new tab when `external` is true)
	 * - 'copy': copies `copyText` to the clipboard and shows a toast
	 * - 'action': dispatches a cancelable `acp:action` CustomEvent
	 * - 'view': activates a slotted `<CommandView id={viewId ?? id}>` inside the dialog
	 */
	kind: CommandKind;
	/** Destination URL or hash anchor (for kind: 'link'). */
	href?: string;
	/** Opens `href` in a new tab with `noopener noreferrer` (for kind: 'link'). */
	external?: boolean;
	/** Text copied to clipboard (for kind: 'copy'). */
	copyText?: string;
	/** Toast confirmation copy shown after execution. */
	toastMessage?: string;
	/** Slotted `<CommandView id="...">` identifier (for kind: 'view'; defaults to `id`). */
	viewId?: string;
	/** Right-aligned badge or shortcut hint (e.g. "↗", "/theme"). */
	hint?: string;
	/**
	 * Slash command trigger(s) without leading slash, e.g. `'theme'` or `['theme', 'dark']`.
	 * Matches when the user enters slash mode (`/...`).
	 */
	slash?: string | string[];
	/**
	 * When true, omits the item from the initial empty-query browse list while keeping it
	 * fully discoverable via search (and slash mode when `slash` is set).
	 */
	searchOnly?: boolean;
	/**
	 * When true, keeps the item out of both the default empty-query listing and normal search,
	 * revealing it only in slash mode (`/...`).
	 */
	hidden?: boolean;
	/** Higher values sort earlier within the same group when no query is active. */
	priority?: number;
}

export interface PaletteActionDetail {
	paletteId: string;
	id: string;
	item: CommandItem;
	/** Specific slash alias matched when executed in slash mode (e.g. 'dark' on /theme). */
	matchedAlias?: string;
	/** Raw palette query at the moment the action was executed. */
	query?: string;
}

export interface PaletteViewDetail {
	paletteId: string;
	viewId: string;
	view: HTMLElement;
	item?: CommandItem;
}

export interface PaletteOpenOptions {
	paletteId?: string;
	query?: string;
	viewId?: string;
}

export interface PaletteToastOptions {
	paletteId?: string;
	durationMs?: number;
	/** Announce politely to screen readers without displaying a visual toast. */
	silent?: boolean;
}

export type PageItemOverride = Partial<
	Omit<CommandItem, 'kind' | 'href' | 'external' | 'copyText' | 'toastMessage' | 'viewId'>
> & {
	/** Set to true to omit a discovered route from the palette. */
	exclude?: boolean;
};

export interface PageDiscoveryOptions {
	/** Group name assigned to discovered pages (defaults to "Pages"). */
	group?: string;
	/** Prefix for generated item IDs (defaults to "page:"). */
	idPrefix?: string;
	/** Automatically assign a slash command derived from each route slug (e.g. '/about' -> ['about']). */
	autoSlash?: boolean;
	/** Route patterns or exact paths to omit (e.g. ['/drafts', /^\/internal/]). */
	exclude?: readonly (string | RegExp)[];
	/** Route ordering preference; unlisted routes follow alphabetically. */
	order?: readonly string[];
	/** Emit canonical trailing slashes on non-root page hrefs (matches Astro's `trailingSlash` config). Defaults to `'never'`. */
	trailingSlash?: 'always' | 'never';
	/** Per-route metadata overrides keyed by normalized path (e.g. '/', '/about'). */
	overrides?: Record<string, PageItemOverride>;
}

export interface DiscoverPagesOptions extends PageDiscoveryOptions {
	/** Directory containing Astro page files (defaults to `<cwd>/src/pages`). */
	pagesDir?: string;
}
