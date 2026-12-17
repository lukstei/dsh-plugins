/**
 * The floating Quote control, portaled into `document.body` so no plugin stacking
 * context can clip it. Position and click behavior are the caller's; the styling
 * mirrors DSH's own selection pill and ships with the component so every bundle
 * carries the same button.
 */
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

// smell: no shared pill component exists upstream; copy QuoteSelection.module.css tokens here
const QUOTE_BUTTON_CSS = `
[data-quote-button] {
	display: inline-flex;
	align-items: center;
	margin: 0;
	padding: 5px 10px;
	border: 0;
	border-radius: 999px;
	corner-shape: round;
	overflow: hidden;
	background: var(--dsw-alias-button-floating-fill);
	--dsw-elevation-stroke-color: var(--dsw-alias-border-l3);
	box-shadow: var(--dsw-elevation-panel);
	color: var(--dsw-alias-label-primary);
	font: var(--dsw-font-xs-13);
	white-space: nowrap;
	cursor: pointer;
}
[data-quote-button]:focus-visible {
	background: var(--dsw-alias-button-floating-hover);
}
@media (hover: hover) {
	[data-quote-button]:hover {
		background: var(--dsw-alias-button-floating-hover);
	}
}
`;

/** The floating Quote button; styled as DSH's own selection pill so every plugin bundle can use it. */
export function QuoteButton({
	top,
	left,
	onQuote,
}: {
	top: number;
	left: number;
	onQuote: () => void;
}): ReactNode {
	return createPortal(
		<>
			<style>{QUOTE_BUTTON_CSS}</style>
			<button
				type="button"
				data-quote-button=""
				style={{
					position: "fixed",
					top,
					left,
					zIndex: 2147483647,
				}}
				// Keep the selection alive until the click lands.
				onPointerDown={(e) => e.preventDefault()}
				onClick={onQuote}
			>
				Quote text
			</button>
		</>,
		document.body,
	);
}
