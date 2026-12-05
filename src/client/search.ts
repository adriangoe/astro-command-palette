import type { CommandItem } from '../types.js';

export interface SearchResult {
	item: CommandItem;
	score: number;
	/** Canonical slash alias (without leading slash) displayed in slash mode. */
	matchedSlash?: string;
	/** Specific slash alias that best matched the user's slash query. */
	matchedAlias?: string;
}

export interface SearchOutput {
	mode: 'browse' | 'search' | 'slash';
	results: SearchResult[];
}

export interface FilterOptions {
	/** When false, empty queries return no items (prompt-only mode). Defaults to true. */
	showBrowse?: boolean;
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

function normalizeSeparators(value: string): string {
	return value.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function isWordBoundary(text: string, index: number): boolean {
	if (index === 0) return true;
	return !WORD_CHAR_RE.test(text[index - 1]);
}

/**
 * Scores a query string against a target string using exact, prefix,
 * word-boundary, or contiguous substring matching.
 */
export function scoreTextMatch(
	rawText: string,
	rawQuery: string,
	options: { wordBoundaryOnly?: boolean } = {}
): number | null {
	const query = normalizeSeparators(rawQuery.trim().toLowerCase());
	if (!query) return 0;

	const text = normalizeSeparators(rawText.toLowerCase());
	if (!text) return null;

	if (text === query) return 120;

	if (text.startsWith(query)) {
		return 100 - Math.min(10, (text.length - query.length) * 0.2);
	}

	let firstIdx = -1;
	let searchFrom = 0;
	while (searchFrom <= text.length - query.length) {
		const idx = text.indexOf(query, searchFrom);
		if (idx === -1) break;
		if (firstIdx === -1) firstIdx = idx;
		if (isWordBoundary(text, idx)) {
			return 88 - Math.min(12, idx * 0.25);
		}
		searchFrom = idx + 1;
	}

	if (!options.wordBoundaryOnly && firstIdx !== -1) {
		return 72 - Math.min(15, firstIdx * 0.3);
	}

	return null;
}

export function normalizeSlashAliases(slash: CommandItem['slash']): string[] {
	if (!slash) return [];
	const raw = Array.isArray(slash) ? slash : [slash];
	return raw
		.map((alias) => alias.trim().replace(/^\/+/, '').toLowerCase())
		.filter(Boolean);
}

function scoreFieldSet(item: CommandItem, token: string): number | null {
	let best = -1;

	const labelScore = scoreTextMatch(item.label, token);
	if (labelScore !== null) best = Math.max(best, labelScore * 1.25);

	if (item.subtitle) {
		const subScore = scoreTextMatch(item.subtitle, token);
		if (subScore !== null) best = Math.max(best, subScore * 0.9);
	}

	if (item.keywords) {
		for (const kw of item.keywords) {
			const kwScore = scoreTextMatch(kw, token);
			if (kwScore !== null) best = Math.max(best, kwScore * 0.85);
		}
	}

	if (item.body) {
		// Require word-boundary matches in long body prose to prevent noisy mid-word hits
		const bodyScore = scoreTextMatch(item.body, token, { wordBoundaryOnly: true });
		if (bodyScore !== null) best = Math.max(best, bodyScore * 0.8);
	}

	const groupScore = scoreTextMatch(item.group, token);
	if (groupScore !== null) best = Math.max(best, groupScore * 0.72);

	return best >= 0 ? best : null;
}

function scoreTokenList(
	item: CommandItem,
	tokens: readonly string[],
	aliases?: readonly string[]
): number | null {
	let total = 0;

	for (const token of tokens) {
		let tokenBest = -1;

		if (aliases) {
			for (const alias of aliases) {
				const aliasScore = scoreTextMatch(alias, token);
				if (aliasScore !== null) tokenBest = Math.max(tokenBest, aliasScore * 1.25);
			}
		}

		const fieldScore = scoreFieldSet(item, token);
		if (fieldScore !== null) tokenBest = Math.max(tokenBest, fieldScore);

		if (tokenBest < 0) return null;
		total += tokenBest;
	}

	return total / tokens.length;
}

function sortByGroupPriority(items: readonly CommandItem[]): CommandItem[] {
	const groups = new Map<string, CommandItem[]>();
	for (const item of items) {
		const bucket = groups.get(item.group);
		if (bucket) {
			bucket.push(item);
		} else {
			groups.set(item.group, [item]);
		}
	}

	const ordered: CommandItem[] = [];
	groups.forEach((entries) => {
		entries.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
		ordered.push(...entries);
	});
	return ordered;
}

/**
 * Filters and ranks commands for a user query.
 * - Empty query: returns visible (non-hidden, non-searchOnly) commands unless `showBrowse` is false.
 * - Query starting with `/`: slash mode, matching slash-enabled commands (including hidden ones).
 * - Other queries: ranked word/substring search across label, subtitle, keywords, body, and group.
 */
export function filterCommands(
	items: readonly CommandItem[],
	rawQuery: string,
	options: FilterOptions = {}
): SearchOutput {
	const trimmed = rawQuery.trim();

	if (!trimmed) {
		if (options.showBrowse === false) {
			return { mode: 'browse', results: [] };
		}
		const visible = sortByGroupPriority(
			items.filter((item) => !item.hidden && !item.searchOnly)
		);
		return {
			mode: 'browse',
			results: visible.map((item) => ({
				item,
				score: item.priority ?? 0,
			})),
		};
	}

	if (trimmed.startsWith('/')) {
		const slashQuery = trimmed.replace(/^\/+/, '').trim().toLowerCase();
		const normalizedSlashQuery = normalizeSeparators(slashQuery);
		const slashTokens = normalizedSlashQuery.split(' ').filter(Boolean);
		const slashEntries = items
			.map((item) => ({ item, aliases: normalizeSlashAliases(item.slash) }))
			.filter((entry) => entry.aliases.length > 0);

		if (!slashQuery) {
			const ordered = [...slashEntries].sort(
				(a, b) => (b.item.priority ?? 0) - (a.item.priority ?? 0)
			);
			return {
				mode: 'slash',
				results: ordered.map(({ item, aliases }) => ({
					item,
					score: item.priority ?? 0,
					matchedSlash: aliases[0],
					matchedAlias: aliases[0],
				})),
			};
		}

		const results: SearchResult[] = [];

		for (const { item, aliases } of slashEntries) {
			let bestScore = -1;
			let bestAlias = aliases[0];

			for (const alias of aliases) {
				const aliasScore = scoreTextMatch(alias, normalizedSlashQuery);
				if (aliasScore !== null) {
					const weighted = aliasScore * 1.4;
					if (weighted > bestScore) {
						bestScore = weighted;
						bestAlias = alias;
					}
				}
			}

			const fieldScore = scoreFieldSet(item, normalizedSlashQuery);
			if (fieldScore !== null && fieldScore > bestScore) {
				bestScore = fieldScore;
			}

			if (bestScore < 0 && slashTokens.length > 1) {
				const tokenScore = scoreTokenList(item, slashTokens, aliases);
				if (tokenScore !== null) {
					bestScore = tokenScore;
				}
			}

			if (bestScore >= 0) {
				results.push({
					item,
					score: bestScore + (item.priority ?? 0) * 0.05,
					matchedSlash: aliases[0],
					matchedAlias: bestAlias,
				});
			}
		}

		results.sort((a, b) => b.score - a.score);
		return { mode: 'slash', results };
	}

	const normalizedQuery = normalizeSeparators(trimmed);
	const tokens = normalizedQuery.split(' ').filter(Boolean);
	const results: SearchResult[] = [];

	for (const item of items) {
		if (item.hidden) continue;

		const fullScore = scoreFieldSet(item, normalizedQuery);
		if (tokens.length === 1) {
			if (fullScore === null) continue;
			results.push({
				item,
				score: fullScore + (item.priority ?? 0) * 0.05,
			});
			continue;
		}

		const tokenScore = scoreTokenList(item, tokens);
		if (tokenScore === null) continue;

		const finalScore = fullScore !== null ? Math.max(fullScore * 1.15, tokenScore) : tokenScore;
		results.push({
			item,
			score: finalScore + (item.priority ?? 0) * 0.05,
		});
	}

	results.sort((a, b) => b.score - a.score);
	return { mode: 'search', results };
}
