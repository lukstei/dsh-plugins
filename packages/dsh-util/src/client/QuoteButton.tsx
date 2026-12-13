/**
 * The floating Quote control, portaled into `document.body` so no plugin stacking
 * context can clip it. Position and click behavior are the caller's; the styling is
 * inline so every bundle carries the same button.
 */
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** The floating Quote button; styled inline so every plugin bundle can use it. */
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
		<button
			type="button"
			data-quote-button=""
			style={{
				position: "fixed",
				top,
				left,
				zIndex: 2147483647,
				height: 24,
				padding: "0 10px",
				fontSize: 11,
				fontWeight: 500,
				fontFamily: "var(--dsw-font-family)",
				color: "#ffffff",
				background: "var(--dsw-alias-interactive-bg-primary, #3b82f6)",
				border: "none",
				borderRadius: 12,
				boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
				cursor: "pointer",
			}}
			// Keep the selection alive until the click lands.
			onPointerDown={(e) => e.preventDefault()}
			onClick={onQuote}
		>
			Quote
		</button>,
		document.body,
	);
}
