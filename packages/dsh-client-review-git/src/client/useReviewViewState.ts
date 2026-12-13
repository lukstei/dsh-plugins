import { reviewCommit } from "@lukstei/dsh-util/review";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { useCallback, useEffect, useRef, useState } from "react";

/** @internal */
export const REVIEW_STORAGE_PREFIX = "dsh-client-review-git:state:v2:";
/** @internal */
export const REVIEW_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface GitReviewViewState {
	version: 2;
	expandedPaths: string[];
	scrollTop: number;
	wrapped: boolean;
	updatedAt: number;
}

/**
 * Storage key of one commit's review layout: a session can keep several review
 * windows open, so the commit is part of the key and windows never overwrite
 * each other's expanded files or scroll position.
 * @internal
 */
export function reviewStateKey(sessionId: string, sha: string): string {
	return `${REVIEW_STORAGE_PREFIX}${sessionId}:${sha}`;
}

/** @internal */
export function readPersistedReviewState(
	sessionId: string,
	sha: string,
): GitReviewViewState | null {
	if (typeof localStorage === "undefined") return null;
	const key = reviewStateKey(sessionId, sha);
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<GitReviewViewState>;
		if (parsed.version !== 2) return null;
		if (
			typeof parsed.updatedAt !== "number" ||
			!Number.isFinite(parsed.updatedAt) ||
			Date.now() - parsed.updatedAt > REVIEW_TTL_MS
		) {
			localStorage.removeItem(key);
			return null;
		}
		return {
			version: 2,
			expandedPaths: Array.isArray(parsed.expandedPaths)
				? parsed.expandedPaths.filter((p): p is string => typeof p === "string")
				: [],
			scrollTop: typeof parsed.scrollTop === "number" ? parsed.scrollTop : 0,
			wrapped: Boolean(parsed.wrapped),
			updatedAt: parsed.updatedAt,
		};
	} catch {
		return null;
	}
}

/** @internal */
export function writePersistedReviewState(
	sessionId: string,
	sha: string,
	state: {
		expandedPaths: string[];
		scrollTop: number;
		wrapped: boolean;
	},
): void {
	if (typeof localStorage === "undefined") return;
	try {
		const payload: GitReviewViewState = {
			version: 2,
			expandedPaths: state.expandedPaths,
			scrollTop: state.scrollTop,
			wrapped: state.wrapped,
			updatedAt: Date.now(),
		};
		localStorage.setItem(
			reviewStateKey(sessionId, sha),
			JSON.stringify(payload),
		);
	} catch {
		// defensive storage isolation
	}
}

/**
 * Per-commit layout of one review pane: which files are open, how far it is
 * scrolled, and whether lines wrap. Each commit has its own record, so two
 * review windows in the same session never share a layout.
 */
export function useReviewViewState(
	sessionId: string,
	scope: PresentedReviewScope,
) {
	const sha = reviewCommit(scope).sha;
	const [initialState] = useState(() =>
		readPersistedReviewState(sessionId, sha),
	);

	const [expandedPaths, setExpandedPaths] = useState<Set<string>>(
		() => new Set(initialState?.expandedPaths ?? []),
	);
	const [wrapped, setWrapped] = useState<boolean>(
		() => initialState?.wrapped ?? false,
	);
	const scrollTopRef = useRef<number>(initialState?.scrollTop ?? 0);
	const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const isFirstMountRef = useRef(true);

	const stateRef = useRef({
		expandedPaths,
		scrollTop: scrollTopRef.current,
		wrapped,
	});
	stateRef.current = {
		expandedPaths,
		scrollTop: scrollTopRef.current,
		wrapped,
	};

	const persist = useCallback(() => {
		writePersistedReviewState(sessionId, sha, {
			expandedPaths: Array.from(stateRef.current.expandedPaths),
			scrollTop: stateRef.current.scrollTop,
			wrapped: stateRef.current.wrapped,
		});
	}, [sessionId, sha]);

	const debouncedPersist = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			clearTimeout(debounceTimerRef.current);
		}
		debounceTimerRef.current = setTimeout(() => {
			debounceTimerRef.current = null;
			persist();
		}, 100);
	}, [persist]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: state values are re-persist triggers; persist reads them via stateRef
	useEffect(() => {
		// edge case: the first mount only restored the layout, so it writes nothing back.
		if (isFirstMountRef.current) {
			isFirstMountRef.current = false;
			return;
		}
		persist();
	}, [expandedPaths, wrapped, persist]);

	useEffect(() => {
		return () => {
			if (debounceTimerRef.current !== null) {
				clearTimeout(debounceTimerRef.current);
				persist();
			}
		};
	}, [persist]);

	const isPathExpanded = useCallback(
		(path: string): boolean => {
			return expandedPaths.has(path);
		},
		[expandedPaths],
	);

	const togglePathExpanded = useCallback((path: string, expand?: boolean) => {
		setExpandedPaths((prev) => {
			const next = new Set(prev);
			const shouldExpand = expand ?? !next.has(path);
			if (shouldExpand) {
				next.add(path);
			} else {
				next.delete(path);
			}
			return next;
		});
	}, []);

	const setScrollTop = useCallback(
		(top: number) => {
			scrollTopRef.current = top;
			debouncedPersist();
		},
		[debouncedPersist],
	);

	const toggleWrapped = useCallback(() => {
		setWrapped((w) => !w);
	}, []);

	return {
		expandedPaths,
		isPathExpanded,
		setPathExpanded: togglePathExpanded,
		togglePathExpanded,
		scrollTop: scrollTopRef.current,
		setScrollTop,
		wrapped,
		toggleWrapped,
	};
}
