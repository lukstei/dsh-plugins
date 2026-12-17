/**
 * Selection-to-popup plumbing for a quotable container: observe selection, scroll and
 * resize, expose the selected range and viewport position, and clear it when the
 * selection collapses or scrolls out of view. It decides nothing about what a quote is.
 */
import { type RefObject, useEffect, useState } from "react";

/** A selection eligible for quoting: its trimmed text, a cloned range and the popup position. */
export interface FloatingQuoteState {
	text: string;
	range: Range;
	/** Viewport coordinates of the popup. */
	top: number;
	left: number;
}

/**
 * Computes 1-based start and end line indices from .line elements intersecting the range.
 * @internal
 */
export function getSelectedLineSpan(
	container: HTMLElement,
	range: Range,
): { min: number; max: number } | null {
	const lineElements = container.querySelectorAll<HTMLElement>(".line");
	if (lineElements.length === 0) return null;

	let min = -1;
	let max = -1;
	const doc = container.ownerDocument;
	const part = doc.createRange();

	for (let i = 0; i < lineElements.length; i++) {
		const line = lineElements[i];
		if (!range.intersectsNode(line)) {
			if (min !== -1) break; // .line elements are sequential DOM siblings
			continue;
		}

		const isStart = line.contains(range.startContainer);
		const isEnd = line.contains(range.endContainer);

		if (!isStart && !isEnd) {
			// Intermediate line strictly spanned by selection
			if (min === -1) min = i;
			max = i;
			continue;
		}

		part.selectNodeContents(line);
		if (isStart) {
			part.setStart(range.startContainer, range.startOffset);
		}
		if (isEnd) {
			part.setEnd(range.endContainer, range.endOffset);
		}

		if (!part.collapsed && part.toString() !== "") {
			if (min === -1) min = i;
			max = i;
		}
	}

	return min === -1 ? null : { min: min + 1, max: max + 1 };
}

/**
 * Track the selection inside `containerRef`.
 *
 * Listeners attach only while `enabled`; `isEligible` can reject a range, and
 * `clearFloatingQuote` also clears the DOM selection.
 */
export function useSelectionQuote({
	containerRef,
	enabled,
	isEligible,
}: {
	containerRef: RefObject<HTMLElement | null>;
	enabled: boolean;
	/** Extra filter on the selection range; defaults to accepting any selection in the container. */
	isEligible?: (range: Range) => boolean;
}): {
	floatingQuote: FloatingQuoteState | null;
	clearFloatingQuote: () => void;
} {
	const [floatingQuote, setFloatingQuote] = useState<FloatingQuoteState | null>(
		null,
	);

	useEffect(() => {
		if (!enabled) {
			setFloatingQuote(null);
			return;
		}

		const update = () => {
			const container = containerRef.current;
			if (!container) {
				setFloatingQuote(null);
				return;
			}
			const sel = window.getSelection();
			if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
				setFloatingQuote(null);
				return;
			}
			const range = sel.getRangeAt(0);
			if (!container.contains(range.commonAncestorContainer)) {
				setFloatingQuote(null);
				return;
			}
			if (isEligible !== undefined && !isEligible(range)) {
				setFloatingQuote(null);
				return;
			}
			const text = sel.toString().trim();
			if (!text) {
				setFloatingQuote(null);
				return;
			}

			const rect = range.getBoundingClientRect();
			// edge case: a scrolled-away selection would pin the button to the viewport edge
			if (rect.bottom < 0 || rect.top > window.innerHeight) {
				setFloatingQuote(null);
				return;
			}
			setFloatingQuote({
				text,
				range: range.cloneRange(),
				top: Math.max(0, rect.top - 38),
				left: Math.max(
					8,
					Math.min(window.innerWidth - 100, rect.left + rect.width / 2 - 42),
				),
			});
		};

		document.addEventListener("selectionchange", update);
		// capture: element scroll does not bubble, but it still runs the capture phase
		window.addEventListener("scroll", update, true);
		window.addEventListener("resize", update);
		return () => {
			document.removeEventListener("selectionchange", update);
			window.removeEventListener("scroll", update, true);
			window.removeEventListener("resize", update);
			setFloatingQuote(null);
		};
	}, [enabled, containerRef, isEligible]);

	const clearFloatingQuote = () => {
		setFloatingQuote(null);
		window.getSelection()?.removeAllRanges();
	};

	return { floatingQuote, clearFloatingQuote };
}
