// Build-time ambient module declaration for .astro component re-exports in src/index.ts.
// Intentionally excluded from emitted dist/ so consuming Astro projects resolve real component Props.
declare module '*.astro' {
	const Component: (props: Record<string, unknown>) => unknown;
	export default Component;
}
