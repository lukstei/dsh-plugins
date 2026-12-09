import { type ReactNode, useLayoutEffect, useRef } from "react";
import { QuoteButton } from "./QuoteButton.tsx";
import {
	numberDiffRows,
	type QuoteActions,
	quoteOf,
	quoteToComposer,
	type SourceKind,
} from "./quote.ts";
import { useSelectionQuote } from "./useSelectionQuote.ts";

/** Declares a quotable file area: mouse quoting here, F3 hints through its data attributes. */
export function QuoteSource({
	kind,
	path,
	cwd,
	inputActions,
	className,
	children,
}: {
	kind: SourceKind;
	/** Absolute file path. */
	path: string;
	/** Folder of the session `inputActions` belongs to. */
	cwd: string | undefined;
	inputActions?: QuoteActions;
	className: string;
	children: ReactNode;
}): ReactNode {
	const containerRef = useRef<HTMLDivElement>(null);
	const { floatingQuote, clearFloatingQuote } = useSelectionQuote({
		containerRef,
		enabled: inputActions !== undefined,
	});
	useLayoutEffect(() => {
		if (kind === "diff" && containerRef.current !== null)
			numberDiffRows(containerRef.current);
	});
	return (
		<div
			ref={containerRef}
			className={className}
			data-quote={kind}
			data-quote-path={path}
		>
			{children}
			{floatingQuote !== null && (
				<QuoteButton
					top={floatingQuote.top}
					left={floatingQuote.left}
					onQuote={() => {
						quoteToComposer(
							quoteOf(floatingQuote.range, floatingQuote.text, cwd),
							inputActions,
						);
						clearFloatingQuote();
					}}
				/>
			)}
		</div>
	);
}
