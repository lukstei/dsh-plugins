/**
 * Purpose: The reply glyph that marks a next-step row as quoting into the reply box.
 * Contract: A 14px stroke icon in the current text color; the ui-primitives set has no reply artwork.
 */
export function ReplyIcon({ size = 14 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.3"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M6.5 3 2.5 7l4 4" />
			<path d="M2.5 7h6a5 5 0 0 1 5 5v1" />
		</svg>
	);
}
