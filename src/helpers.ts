import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type {
	CommandItem,
	CommandKind,
	DiscoverPagesOptions,
	PageDiscoveryOptions,
	PageItemOverride,
	SlashKeyMode,
} from './types.js';

export type {
	CommandItem,
	CommandKind,
	DiscoverPagesOptions,
	PageDiscoveryOptions,
	PageItemOverride,
	SlashKeyMode,
};

const PAGE_EXTENSIONS = new Set(['.astro', '.md', '.mdx', '.html']);
const DEFAULT_EXCLUDED_ROUTES = new Set(['/404', '/500']);
const YAML_BLOCK_SCALAR_RE = /^[|>][+-]?\d*$/;

function stripLeadingRelativeDot(rawPath: string): string {
	return rawPath.replace(/\\/g, '/').trim().replace(/^(?:\.\/)+/, '');
}

function normalizeRoutePath(rawPath: string): string {
	let route = stripLeadingRelativeDot(rawPath);
	route = route.replace(/^\/?src\/pages/i, '');
	route = route.replace(/\.(astro|mdx?|html)$/i, '');
	if (!route.startsWith('/')) route = `/${route}`;
	route = route.replace(/\/index$/i, '') || '/';
	if (route.length > 1) {
		route = route.replace(/\/+$/, '') || '/';
	}
	return route;
}

function isUnsupportedFileExtension(rawPath: string): boolean {
	const cleaned = stripLeadingRelativeDot(rawPath);
	const leaf = cleaned.split('/').pop() ?? '';
	const dotIdx = leaf.lastIndexOf('.');
	if (dotIdx <= 0) return false;
	const ext = leaf.slice(dotIdx).toLowerCase();
	return !PAGE_EXTENSIONS.has(ext);
}

function isSkippedPagePath(rawPath: string, normalizedRoute: string): boolean {
	const cleaned = stripLeadingRelativeDot(rawPath);
	if (isUnsupportedFileExtension(cleaned)) return true;

	const segments = cleaned.split('/').filter(Boolean);
	for (const segment of segments) {
		if (segment.startsWith('_') || segment.startsWith('.')) return true;
		if (segment.includes('[') || segment.includes(']')) return true;
	}
	return DEFAULT_EXCLUDED_ROUTES.has(normalizedRoute);
}

function humanizeRoute(route: string): string {
	if (route === '/') return 'Home';
	const segments = route.split('/').filter(Boolean);
	const leaf = segments[segments.length - 1] ?? route;
	return leaf
		.split(/[-_]+/)
		.filter(Boolean)
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ');
}

function matchesExclusion(
	route: string,
	patterns: readonly (string | RegExp)[] | undefined
): boolean {
	if (!patterns || patterns.length === 0) return false;
	return patterns.some((pattern) =>
		typeof pattern === 'string'
			? normalizeRoutePath(pattern) === route
			: pattern.test(route)
	);
}

function unquoteYamlScalar(raw: string): string | undefined {
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'"))
	) {
		const inner = trimmed.slice(1, -1).trim();
		return inner || undefined;
	}
	const withoutComment = trimmed.replace(/\s+#.*$/, '').trim();
	if (!withoutComment || YAML_BLOCK_SCALAR_RE.test(withoutComment)) {
		return undefined;
	}
	return withoutComment;
}

function readMarkdownFrontmatterMeta(filePath: string): { title?: string; description?: string } {
	try {
		const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
		const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
		if (!match) return {};
		const fm = match[1];
		const titleMatch = fm.match(/^title:\s*(.*)$/m);
		const descMatch = fm.match(/^description:\s*(.*)$/m);
		return {
			title: titleMatch ? unquoteYamlScalar(titleMatch[1]) : undefined,
			description: descMatch ? unquoteYamlScalar(descMatch[1]) : undefined,
		};
	} catch {
		return {};
	}
}

/**
 * Pure helper that converts a list of Astro page paths
 * (for example `['/src/pages/index.astro', '/src/pages/about.astro']` or `['/', '/about']`)
 * into sorted navigation `CommandItem` entries.
 */
export function itemsFromPaths(
	paths: readonly string[],
	options: PageDiscoveryOptions = {},
	metaByRoute: ReadonlyMap<string, { title?: string; description?: string }> = new Map()
): CommandItem[] {
	const {
		group = 'Pages',
		idPrefix = 'page:',
		autoSlash = false,
		exclude,
		order = ['/'],
		trailingSlash = 'never',
		overrides = {},
	} = options;

	const normalizedOrder = order.map(normalizeRoutePath);
	const normalizedOverrides = new Map(
		Object.entries(overrides).map(([key, value]) => [normalizeRoutePath(key), value])
	);

	const seenRoutes = new Set<string>();
	const items: CommandItem[] = [];

	for (const rawPath of paths) {
		const route = normalizeRoutePath(rawPath);
		if (isSkippedPagePath(rawPath, route)) continue;
		if (seenRoutes.has(route)) continue;
		if (matchesExclusion(route, exclude)) continue;

		const override = normalizedOverrides.get(route);
		if (override?.exclude) continue;

		seenRoutes.add(route);
		const fmMeta = metaByRoute.get(route);
		const slugId = route === '/' ? 'home' : route.slice(1).replace(/\//g, '-');
		const href = route !== '/' && trailingSlash === 'always' ? `${route}/` : route;

		const overrideFields = { ...override };
		delete overrideFields.exclude;

		const defaults: CommandItem = {
			id: `${idPrefix}${slugId}`,
			label: fmMeta?.title ?? humanizeRoute(route),
			subtitle: fmMeta?.description,
			group,
			kind: 'link',
			href,
			keywords: route === '/' ? ['home', 'index'] : undefined,
			slash: autoSlash ? [slugId] : undefined,
		};

		items.push({
			...defaults,
			...overrideFields,
			kind: 'link',
			href,
		});
	}

	items.sort((a, b) => {
		const aRoute = normalizeRoutePath(a.href ?? '');
		const bRoute = normalizeRoutePath(b.href ?? '');
		const aOrder = normalizedOrder.indexOf(aRoute);
		const bOrder = normalizedOrder.indexOf(bRoute);
		if (aOrder !== -1 && bOrder !== -1) return aOrder - bOrder;
		if (aOrder !== -1) return -1;
		if (bOrder !== -1) return 1;
		return aRoute.localeCompare(bRoute);
	});

	return items;
}

function collectPageFiles(rootDir: string, currentDir: string, out: string[]): void {
	let entries: string[];
	try {
		entries = readdirSync(currentDir);
	} catch {
		return;
	}

	for (const entry of entries) {
		if (entry.startsWith('.') || entry.startsWith('_')) continue;
		const fullPath = path.join(currentDir, entry);
		let stats;
		try {
			stats = statSync(fullPath);
		} catch {
			continue;
		}
		if (stats.isDirectory()) {
			if (entry.includes('[') || entry.includes(']')) continue;
			collectPageFiles(rootDir, fullPath, out);
		} else if (stats.isFile()) {
			const ext = path.extname(entry).toLowerCase();
			if (!PAGE_EXTENSIONS.has(ext)) continue;
			const relPath = `/${path.relative(rootDir, fullPath).replace(/\\/g, '/')}`;
			out.push(relPath);
		}
	}
}

/**
 * Build-time Node helper that scans `src/pages/` and turns static Astro/Markdown
 * routes into command palette items automatically, skipping 404/500, `_` partials,
 * API endpoints, and dynamic `[param]` routes.
 */
export function discoverPages(options: DiscoverPagesOptions = {}): CommandItem[] {
	const pagesDir = options.pagesDir ?? path.resolve(process.cwd(), 'src/pages');
	const relPaths: string[] = [];
	collectPageFiles(pagesDir, pagesDir, relPaths);

	const metaByRoute = new Map<string, { title?: string; description?: string }>();
	for (const relPath of relPaths) {
		const ext = path.extname(relPath).toLowerCase();
		if (ext === '.md' || ext === '.mdx') {
			const absPath = path.join(pagesDir, relPath.slice(1));
			const meta = readMarkdownFrontmatterMeta(absPath);
			if (meta.title || meta.description) {
				metaByRoute.set(normalizeRoutePath(relPath), meta);
			}
		}
	}

	return itemsFromPaths(relPaths, options, metaByRoute);
}

/**
 * Maps an Astro Content Collection (or any typed array) into `CommandItem[]`,
 * dropping `null` / `undefined` entries cleanly.
 */
export function itemsFromCollection<T>(
	entries: readonly T[],
	mapEntry: (entry: T, index: number) => CommandItem | null | undefined
): CommandItem[] {
	const items: CommandItem[] = [];
	entries.forEach((entry, index) => {
		const mapped = mapEntry(entry, index);
		if (mapped) items.push(mapped);
	});
	return items;
}

/**
 * Flattens command lists, drops falsy entries, and deduplicates by `id` (first occurrence wins).
 */
export function defineCommands(
	...lists: readonly (
		| CommandItem
		| readonly (CommandItem | null | undefined | false)[]
		| null
		| undefined
		| false
	)[]
): CommandItem[] {
	const seen = new Set<string>();
	const result: CommandItem[] = [];

	for (const entry of lists) {
		if (!entry) continue;
		const batch = Array.isArray(entry) ? entry : [entry];
		for (const item of batch) {
			if (!item || seen.has(item.id)) continue;
			seen.add(item.id);
			result.push(item);
		}
	}

	return result;
}

function decodeNumericEntity(raw: string, codePoint: number): string {
	if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return raw;
	// Drop invisible formatting code points (zero-width space, word joiner, soft hyphen, BOM)
	if (codePoint === 0x2060 || codePoint === 0x200b || codePoint === 0x00ad || codePoint === 0xfeff) {
		return '';
	}
	try {
		return String.fromCodePoint(codePoint);
	} catch {
		return raw;
	}
}

/**
 * Strips Markdown formatting and raw HTML tags into clean single-line plain text
 * suitable for `CommandItem.body` indexing at build time.
 */
export function extractSearchText(
	markdown: string | undefined,
	options: { maxLength?: number } = {}
): string | undefined {
	if (!markdown) return undefined;

	let text = markdown
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`([^`]+)`/g, '$1')
		.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/^\s{0,3}(?:>+\s*)+/gm, '')
		.replace(/^\s{0,3}#{1,6}\s+/gm, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => decodeNumericEntity(m, parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (m, dec: string) => decodeNumericEntity(m, parseInt(dec, 10)))
		.replace(/&rsquo;|&lsquo;/gi, "'")
		.replace(/&rdquo;|&ldquo;|&quot;/gi, '"')
		.replace(/&mdash;/gi, '—')
		.replace(/&ndash;/gi, '–')
		.replace(/&hellip;/gi, '…')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&amp;/gi, '&')
		.replace(/&nbsp;/gi, ' ')
		.replace(/(?<!\w)_+|_+(?!\w)/g, ' ')
		.replace(/[*~]+/g, ' ')
		.replace(/[\u200b\u2060\ufeff]/g, '')
		.replace(/\s+/g, ' ')
		.trim();

	if (!text) return undefined;

	if (options.maxLength && text.length > options.maxLength) {
		const sliced = text.slice(0, options.maxLength);
		const lastSpace = sliced.lastIndexOf(' ');
		text = (lastSpace > options.maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim();
	}

	return text;
}
