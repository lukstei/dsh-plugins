/**
 * @dsh-hack H-B1-14-link-context-menu
 * @kind capability-gap
 * @env client
 * @layer core
 * @detect manual
 * @gap the shared context-menu trigger cancels the native `contextmenu` event on HTTP(S) Markdown links even when no `url` contribution is registered, and exposes no API to make the trigger decline the gesture
 * @breaks if Markdown links stop being plain `http:`/`https:` anchors or the trigger stops cancelling in the bubble phase, the capture listener then restores the wrong gesture or no longer matters
 * @removal-trigger the trigger leaves the native context menu alone when its target kind has no registered contributions
 * @proposed `getTriggerProps` declines the gesture (no `preventDefault` and no menu) when no contribution for the target kind is registered
 *
 * Captures `contextmenu` on HTTP(S) anchors and asks the caller whether the native
 * browser menu should win; when it should, stops the event before upstream's
 * bubble-phase trigger can cancel it. It deliberately owns no provider check or
 * menu-close policy: whether the DSH menu yields stays with the call site.
 */

/**
 * Capture `contextmenu` on HTTP(S) anchors under `root` and let `keepNative` decide.
 *
 * `keepNative(anchor)` runs for a context-menu gesture on an HTTP(S) anchor (or a
 * descendant of one); returning `true` stops propagation in the capture phase so a
 * later bubble-phase trigger cannot cancel the event, leaving the browser's own link
 * menu in charge. Returning `false` leaves the event untouched for the DSH trigger.
 * Non-HTTP(S) anchors, targets outside an anchor, non-element targets and an absent
 * `root` (host-side tests) are ignored. The returned restore removes the listener and
 * is idempotent.
 */
export function captureLinkContextMenus(
	root: Document | undefined,
	keepNative: (anchor: HTMLAnchorElement) => boolean,
): () => void {
	if (root === undefined) return () => {};
	const listener = (event: MouseEvent): void => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const anchor = target.closest<HTMLAnchorElement>("a[href]");
		if (anchor === null) return;
		if (anchor.protocol !== "http:" && anchor.protocol !== "https:") return;
		if (keepNative(anchor)) event.stopPropagation();
	};
	root.addEventListener("contextmenu", listener, true);
	let active = true;
	return () => {
		if (!active) return;
		active = false;
		root.removeEventListener("contextmenu", listener, true);
	};
}
