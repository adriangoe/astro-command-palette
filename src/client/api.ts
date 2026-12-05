import type {
	CommandItem,
	PaletteActionDetail,
	PaletteOpenOptions,
	PaletteToastOptions,
	PaletteViewDetail,
} from '../types.js';

export type {
	CommandItem,
	PaletteActionDetail,
	PaletteOpenOptions,
	PaletteToastOptions,
	PaletteViewDetail,
};

export const ACP_EVENTS = {
	REQUEST_OPEN: 'acp:request-open',
	REQUEST_CLOSE: 'acp:request-close',
	REQUEST_TOAST: 'acp:request-toast',
	ACTION: 'acp:action',
	VIEW_OPEN: 'acp:view-open',
	VIEW_CLOSE: 'acp:view-close',
} as const;

export const DEFAULT_PALETTE_ID = 'acp-palette';

function onPaletteEvent<T extends { paletteId: string }>(
	eventName: string,
	handler: (detail: T, event: CustomEvent<T>) => void,
	paletteId?: string
): () => void {
	const listener = (event: Event) => {
		if (!(event instanceof CustomEvent)) return;
		const detail = event.detail;
		if (typeof detail !== 'object' || detail === null) return;
		const typed = detail as T;
		if (paletteId && typed.paletteId !== paletteId) return;
		handler(typed, event as CustomEvent<T>);
	};
	document.addEventListener(eventName, listener);
	return () => document.removeEventListener(eventName, listener);
}

export function openCommandPalette(options: PaletteOpenOptions = {}): void {
	document.dispatchEvent(
		new CustomEvent(ACP_EVENTS.REQUEST_OPEN, {
			detail: {
				paletteId: options.paletteId ?? DEFAULT_PALETTE_ID,
				query: options.query,
				viewId: options.viewId,
			},
		})
	);
}

export function closeCommandPalette(paletteId: string = DEFAULT_PALETTE_ID): void {
	document.dispatchEvent(
		new CustomEvent(ACP_EVENTS.REQUEST_CLOSE, {
			detail: { paletteId },
		})
	);
}

export function showToast(message: string, options: PaletteToastOptions = {}): void {
	document.dispatchEvent(
		new CustomEvent(ACP_EVENTS.REQUEST_TOAST, {
			detail: {
				paletteId: options.paletteId ?? DEFAULT_PALETTE_ID,
				message,
				durationMs: options.durationMs,
				silent: options.silent,
			},
		})
	);
}

export function onPaletteAction(
	handler: (detail: PaletteActionDetail, event: CustomEvent<PaletteActionDetail>) => void,
	paletteId?: string
): () => void {
	return onPaletteEvent<PaletteActionDetail>(ACP_EVENTS.ACTION, handler, paletteId);
}

export function onPaletteViewOpen(
	handler: (detail: PaletteViewDetail) => void,
	paletteId?: string
): () => void {
	return onPaletteEvent<PaletteViewDetail>(ACP_EVENTS.VIEW_OPEN, (detail) => handler(detail), paletteId);
}

export function onPaletteViewClose(
	handler: (detail: PaletteViewDetail) => void,
	paletteId?: string
): () => void {
	return onPaletteEvent<PaletteViewDetail>(ACP_EVENTS.VIEW_CLOSE, (detail) => handler(detail), paletteId);
}
