import { StateDot } from "@deepseek-ai/dsh-client-ui-primitives";
import { useEffect, useState } from "react";

const SLOW_MS = 1500;

/**
 * Purpose: A centered spinner with a label, which explains itself once the wait gets long.
 * Contract:
 * - Inputs: The label, and an optional note shown after 1.5 s.
 * - Outputs: A status element filling its container.
 * - Throws / Errors: Never throws.
 */
export function KanbanLoading({
	label,
	slowNote,
}: {
	readonly label: string;
	readonly slowNote?: string;
}) {
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setSlow(true), SLOW_MS);
		return () => clearTimeout(timer);
	}, []);
	return (
		<div className="dsh-kanban-loading" role="status">
			<StateDot state="ongoing" size={22} />
			<span>{label}</span>
			{slow && slowNote !== undefined && (
				<span className="dsh-kanban-loading-note">{slowNote}</span>
			)}
		</div>
	);
}
