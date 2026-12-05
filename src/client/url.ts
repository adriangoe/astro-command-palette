const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

export type SamePageMatch = { kind: 'hash'; hash: string } | { kind: 'top' } | null;

function getDefaultBaseHref(): string {
	return typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
}

function normalizePathname(pathname: string): string {
	return pathname.replace(/\/+$/, '') || '/';
}

function parseSameOriginRoute(
	href: string,
	currentHref: string
): { current: URL; target: URL; samePath: boolean } | null {
	let current: URL;
	let target: URL;
	try {
		current = new URL(currentHref);
		target = new URL(href, current);
	} catch {
		return null;
	}
	if (target.origin !== current.origin) return null;
	return {
		current,
		target,
		samePath: normalizePathname(target.pathname) === normalizePathname(current.pathname),
	};
}

/**
 * Validates a command href against an allowlist of safe protocols and applies a subpath
 * `basePrefix` to root-relative internal URLs. Returns `null` for unsafe or malformed URLs.
 */
export function resolveAppHref(
	href: string,
	external: boolean,
	basePrefix: string,
	baseHref: string = getDefaultBaseHref()
): string | null {
	const trimmed = href.trim();
	if (!trimmed) return null;
	if (!external && trimmed.startsWith('//')) return null;

	let candidate = trimmed;
	if (
		!external &&
		basePrefix &&
		trimmed.startsWith('/') &&
		trimmed !== basePrefix &&
		!trimmed.startsWith(`${basePrefix}/`)
	) {
		candidate = `${basePrefix}${trimmed}`;
	}

	try {
		const parsed = new URL(candidate, baseHref);
		if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
			return null;
		}
	} catch {
		return null;
	}

	return candidate;
}

/**
 * Checks whether `href` points to the current page (either a same-page `#hash` anchor
 * or the exact same path + search query with no hash).
 */
export function getSamePageMatch(
	href: string,
	currentHref: string = getDefaultBaseHref()
): SamePageMatch {
	const parsed = parseSameOriginRoute(href, currentHref);
	if (!parsed || !parsed.samePath || parsed.target.search !== parsed.current.search) {
		return null;
	}
	return parsed.target.hash ? { kind: 'hash', hash: parsed.target.hash } : { kind: 'top' };
}

/**
 * Checks whether `href` represents the active route itself (matching origin and pathname,
 * with no hash anchor or query string).
 */
export function isCurrentPageLink(
	href: string,
	currentHref: string = getDefaultBaseHref()
): boolean {
	const parsed = parseSameOriginRoute(href, currentHref);
	if (!parsed || !parsed.samePath) return false;
	return !parsed.target.hash && !parsed.target.search;
}
