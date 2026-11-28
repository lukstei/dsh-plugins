/** Context occupancy an ACP agent reported, as the adapter exposes it. */
export interface AcpUsage {
	readonly used: number;
	readonly size: number;
}

export type AcpUsageSubscribe = (
	sessionId: string,
	onUsage: (usage: AcpUsage | undefined) => void,
) => () => void;

// smell: module-level seat; the optional ACP scope in `index.ts` fills it, so the ring needs no
// hard dependency on the adapter.
let subscribe: AcpUsageSubscribe | undefined;
const listeners = new Set<() => void>();

export function setAcpUsageSubscriber(
	next: AcpUsageSubscribe | undefined,
): void {
	subscribe = next;
	for (const listener of listeners) listener();
}

/** `useSyncExternalStore` seat, so a ring mounted before the adapter or after a reconnect re-subscribes. */
export function subscribeAcpUsageSubscriber(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function currentAcpUsageSubscriber(): AcpUsageSubscribe | undefined {
	return subscribe;
}
