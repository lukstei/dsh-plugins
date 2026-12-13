/**
 * Age phrases for every plugin surface that stamps a card, a row or a popover.
 * The coarse form is the product: a surface names roughly when something last
 * moved, so everything under a minute reads as "just now" instead of counting
 * seconds. Review-card ages keep their `Intl` form in
 * `@lukstei/dsh-client-review-git` (`src/client/relativeTime.ts`); that
 * surface shows precise commit dates.
 */

/** The unit that fits one age, with its floored count. */
interface AgeBucket {
	readonly unit: "now" | "minutes" | "hours" | "days";
	readonly count: number;
}

/** The coarsest floored unit of `timestamp - now`; a future timestamp reads as "now". */
function ageBucket(timestamp: number, now: number): AgeBucket {
	const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
	if (seconds < 60) return { unit: "now", count: 0 };
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return { unit: "minutes", count: minutes };
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return { unit: "hours", count: hours };
	return { unit: "days", count: Math.floor(hours / 24) };
}

/**
 * Coarse age of a timestamp: "just now" under a minute, then "Nm ago",
 * "Nh ago", and "Nd ago" with every unit floored.
 * @param timestamp - the moment being described, ms.
 * @param now - current time, ms.
 * @returns the age phrase; a future timestamp reads as "just now".
 */
export function formatAge(timestamp: number, now: number = Date.now()): string {
	const bucket = ageBucket(timestamp, now);
	switch (bucket.unit) {
		case "now":
			return "just now";
		case "minutes":
			return `${bucket.count}m ago`;
		case "hours":
			return `${bucket.count}h ago`;
		case "days":
			return `${bucket.count}d ago`;
	}
}

/**
 * The same buckets in the compact form a dense row uses ("now", "5m", "2h",
 * "3d"). One bucket table, so a wording change cannot desynchronize the two forms.
 * @param timestamp - the moment being described, ms.
 * @param now - current time, ms.
 * @returns the compact age; a future timestamp reads as "now".
 */
export function formatCompactAge(
	timestamp: number,
	now: number = Date.now(),
): string {
	const bucket = ageBucket(timestamp, now);
	switch (bucket.unit) {
		case "now":
			return "now";
		case "minutes":
			return `${bucket.count}m`;
		case "hours":
			return `${bucket.count}h`;
		case "days":
			return `${bucket.count}d`;
	}
}
