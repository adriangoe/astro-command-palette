# `@adriangoe/astro-command-palette`

Zero-dependency, strict-CSP, accessible command palette component package for Astro.

## Features

- **Zero runtime dependencies:** Pure Astro components, native `<dialog>`, and vanilla TypeScript.
- **Strict-CSP safe (`script-src 'self'; style-src 'self'`):** No inline JS/CSS, no `element.style.*`, and no `innerHTML`. Build-time command data passes through `<script type="application/json">`.
- **WCAG-friendly keyboard & screen-reader UX:** WAI-ARIA combobox (`aria-activedescendant`), debounced polite live announcements, top-layer `popover="manual"` toast, focus restoration, `⌘K`/`Ctrl+K`, opt-in `/` shortcut, and `↑`/`↓`/`Home`/`End`/`Enter`/`Escape`.
- **Build-time discovery helpers:** `discoverPages()` scans `src/pages/` automatically, `itemsFromCollection()` maps Astro Content Collections, and `extractSearchText()` prepares Markdown/HTML body prose for word-boundary search.
- **Slash commands & slotted `<CommandView>` panels:** Support visible or hidden `/...` commands and modal sub-views kept inside an inert HTML5 `<template>` until opened, with `acp:view-open` / `acp:view-close` lifecycle events.
- **Themeable via CSS custom properties (`--acp-*`):** Automatic light/dark defaults, `forced-colors`, `prefers-reduced-motion`, `data-nosnippet` crawler exclusion, and `@media print` cleanup.

## Installation

Requires **Astro >= 5** and **Node >= 20**.

```bash
npm install github:adriangoe/astro-command-palette#v0.1.1
```

*(Pin a release tag or commit SHA for reproducible deploys. On npm >= 12, which blocks git dependencies by default with `EALLOWGIT`, add `allow-git=root` to your project's `.npmrc` or pass `--allow-git=root`.)*

## Strict CSP Configuration

To satisfy `style-src 'self'` without inline `<style>` tags, configure Astro to emit external stylesheets in `astro.config.mjs`:

```js
export default defineConfig({
	build: {
		inlineStylesheets: 'never',
	},
});
```

## Quick Start

```astro
---
import { CommandPalette, CommandTrigger } from '@adriangoe/astro-command-palette';
import {
	discoverPages,
	extractSearchText,
	itemsFromCollection,
	defineCommands,
} from '@adriangoe/astro-command-palette/helpers';
import { getCollection } from 'astro:content';

const posts = await getCollection('blog');

const commands = defineCommands(
	discoverPages({
		autoSlash: true,
		order: ['/', '/about', '/blog'],
		overrides: {
			'/': { label: 'Home', slash: ['home'] },
		},
	}),
	itemsFromCollection(posts, (post) => ({
		id: `post:${post.id}`,
		label: post.data.title,
		subtitle: post.data.description,
		body: extractSearchText(post.body, { maxLength: 500 }),
		group: 'Posts',
		kind: 'link',
		href: `/blog/${post.id}`,
		searchOnly: true,
	})),
	[
		{
			id: 'copy-email',
			label: 'Copy email',
			hint: 'hello@example.com',
			group: 'Actions',
			kind: 'copy',
			copyText: 'hello@example.com',
			toastMessage: 'Copied email address',
			slash: ['email', 'mail'],
		},
		{
			id: 'toggle-theme',
			label: 'Toggle theme',
			group: 'Actions',
			kind: 'action',
			slash: ['theme', 'dark', 'light'],
		},
	]
);
---

<footer>
	<CommandTrigger />
</footer>

<CommandPalette items={commands} slashKey="slash" />

<script>
	import { onPaletteAction, showToast } from '@adriangoe/astro-command-palette/client';

	onPaletteAction(({ id }) => {
		if (id === 'toggle-theme') {
			document.getElementById('theme-toggle')?.click();
			showToast('Toggled theme', { silent: true });
		}
	});
</script>
```

## Components & Props

### `<CommandPalette>`

| Prop | Default | Description |
| :--- | :--- | :--- |
| `items` | *(required)* | Array of `CommandItem` objects built at build time |
| `id` | `'acp-palette'` | Unique palette ID matching `<CommandTrigger paletteId>` |
| `label` | `'Command palette'` | Accessible dialog label (`aria-label`) |
| `searchLabel` | `'Search'` | Screen-reader label for the combobox input |
| `placeholder` | `'Search or /…'` | Visible input placeholder |
| `emptyMessage` | `'No results.'` | Empty state copy for normal search |
| `slashEmptyMessage` | `'No matching commands.'` | Empty state copy for `/...` queries |
| `shortcuts` | `true` | Enable `⌘K`/`Ctrl+K` (and optional `/`) global shortcuts |
| `slashKey` | `false` | `false` (WCAG 2.1.4 safe default), `'search'` (open empty), or `'slash'` (pre-fill `/`) |
| `showBrowse` | `true` | Show non-`searchOnly` items when the input is empty (`false` for a prompt-only bar) |
| `enableToast` | `true` | Render the built-in polite status toast |
| `class` | *(none)* | Optional class(es) added to `.acp-root` |

### `<CommandTrigger>`

Renders quiet borderless `⌘k` / `ctrl k` monospace text on keyboard-first devices and switches to a borderless search icon on touch-only (`hover: none` & `pointer: coarse`) devices unless `hideOnTouch` is set.

| Prop | Default | Description |
| :--- | :--- | :--- |
| `paletteId` | `'acp-palette'` | Target palette ID |
| `label` | `'Open command palette'` *(only when no default slot is provided)* | Accessible `aria-label` |
| `hideOnTouch` | `false` | Hide completely on touch-only devices instead of showing the search icon |
| `class` | *(none)* | Optional class(es) added to `.acp-trigger` |

### `<CommandView>`

| Prop | Default | Description |
| :--- | :--- | :--- |
| `id` | *(required)* | Matches a `kind: 'view'` item's `viewId` (or `id`) |
| `title` | *(required)* | Heading displayed at the top of the view |
| `subtitle` | *(none)* | Optional secondary header copy |
| `backLabel` | `'back'` | Label for the back button |
| `class` | *(none)* | Optional class(es) added to `.acp-view` |

*Tip:* You can also import components directly (`@adriangoe/astro-command-palette/CommandTrigger.astro`, `/CommandPalette.astro`, `/CommandView.astro`) to avoid barrel bundling on pages that only render a trigger, and import pure TypeScript types from `@adriangoe/astro-command-palette/types` (or `/helpers` and `/client`).

## `CommandItem` Schema & Helpers

| Field | Required | Description |
| :--- | :--- | :--- |
| `id`, `label`, `group`, `kind` | Yes | Unique ID, display label, section group, and `'link' \| 'copy' \| 'action' \| 'view'` |
| `href` | For `link` | Destination URL or hash anchor |
| `copyText` | For `copy` | Text written to clipboard |
| `external` | No (`link`) | Opens `href` in a new tab with `noopener noreferrer` |
| `viewId` | No (`view`) | Target `<CommandView id>` (defaults to `id`) |
| `toastMessage` | No (`copy`, `action`) | Custom toast confirmation copy shown after execution |
| `subtitle`, `body`, `keywords` | No | Secondary line, word-boundary indexed body prose, and extra search terms |
| `slash`, `hint`, `priority` | No | Slash trigger alias(es), right-hand hint, and sort priority |
| `searchOnly`, `hidden` | No | Omit from initial browse (`searchOnly`) or hide from both browse and normal search (`hidden`, slash-only) |

Build-time Node helpers (`@adriangoe/astro-command-palette/helpers`):

- `discoverPages({ pagesDir?, group?, idPrefix?, autoSlash?, exclude?, order?, trailingSlash?, overrides? })`: scans `src/pages/` in Node, reads Markdown frontmatter, and skips `404`/`500`, `_` partials, endpoints, and `[param]` routes.
- `itemsFromPaths(paths, options?, metaByRoute?)`: converts an explicit list of page paths into sorted `CommandItem` links.
- `itemsFromCollection(entries, mapEntry)`: maps content collections while dropping `null`/`undefined`.
- `defineCommands(...lists)`: flattens, strips falsy entries, and deduplicates by `id` (first wins).
- `extractSearchText(markdown, { maxLength? })`: strips Markdown/HTML into clean single-line text for `CommandItem.body`.

## Slotted Sub-Views (`<CommandView>`)

Pair a `<CommandView id="...">` slot child with a matching `CommandItem` of `kind: 'view'`:

```astro
---
const commands = [
	{
		id: 'whoami',
		label: 'About',
		group: 'Info',
		kind: 'view',
		viewId: 'whoami', // optional (defaults to `id`)
		slash: 'whoami',
		hidden: true,
	},
];
---

<CommandPalette items={commands}>
	<CommandView id="whoami" title="/whoami">
		<p>Your static or interactive Astro markup here.</p>
	</CommandView>
</CommandPalette>
```

Add `data-acp-autofocus` to an element inside `<CommandView>` to receive focus on open (otherwise focus moves to the `← back` button so pressing `Enter` or `Escape` exits cleanly back to the list). Listen for `onPaletteViewOpen` and `onPaletteViewClose` from `@adriangoe/astro-command-palette/client` to mount or tear down interactive views.

## Client API (`@adriangoe/astro-command-palette/client`)

- `openCommandPalette({ paletteId?, query?, viewId? })`: Open the palette programmatically.
- `closeCommandPalette(paletteId?)`: Close the palette.
- `showToast(message, { paletteId?, durationMs?, silent? })`: Display a polite top-layer toast (or announce to screen readers only when `silent: true`).
- `onPaletteAction(handler, paletteId?)`: Subscribe to `kind: 'action'` commands (`detail` includes `{ paletteId, id, item, matchedAlias, query }`; call `event.preventDefault()` to keep the dialog open). Returns an unsubscribe function.
- `onPaletteViewOpen(handler, paletteId?)` / `onPaletteViewClose(handler, paletteId?)`: Subscribe to `<CommandView>` lifecycle events. Return unsubscribe functions.

## Styling Tokens

Override any of these CSS custom properties on `:root` (or on `.acp-root` / `.acp-trigger`):

| Token | Purpose |
| :--- | :--- |
| `--acp-bg` | Dialog and toast background |
| `--acp-surface-subtle` | Active option background wash |
| `--acp-backdrop` | Dialog backdrop scrim |
| `--acp-text` | Primary item text |
| `--acp-text-secondary` | Secondary UI copy |
| `--acp-text-muted` | Subtitles, placeholders, group labels, metadata |
| `--acp-border` | Dialog, input, and toast hairline border |
| `--acp-accent` | Active text, inset active indicator, slash commands, focus outlines |
| `--acp-shadow` | Dialog and toast elevation shadow |
| `--acp-radius` | Dialog and toast corner radius |
| `--acp-item-radius` | Result row corner radius |
| `--acp-font-sans` | Primary UI font stack |
| `--acp-font-mono` | Monospace accents (trigger, group labels, slash commands, toast) |
