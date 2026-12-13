/**
 * @dsh-hack H-B1-1-method-override
 * @kind method-override
 * @env client
 * @layer core
 * @detect runtime-guard
 * @gap no interception seam on the client `uiWorkspace` / `sidebarRight` navigation methods, so routing a request into a column pane means replacing the service methods and putting them back on disposal
 * @breaks if the service methods stop being writable own properties (an assignment no longer sticks, so the override never runs), or the descriptor read at restoration stops matching the installed wrapper (restore then leaves the wrapper in place)
 * @removal-trigger upstream exposes a navigation interceptor or delegation hook (e.g. ctx.navigation.registerInterceptor)
 *
 * Owns the mechanics of one method override — capture, installation, pass-through and
 * restoration — and the capture-phase document link filter.
 * It deliberately does not route: no plugin state, no default target, no mode check. The
 * replacement function and the click decision are the call site's arguments, so every
 * routing rule stays in the plugin.
 */

/** The installed call signature of `F`, with its type parameters resolved. */
type Callable<F> = F extends (...args: infer A) => infer R
	? (...args: A) => R
	: never;

/**
 * Replace `service[key]` with `wrap(original)` and return a restore function.
 *
 * The installed wrapper runs the replacement while this override is active; after
 * disposal it forwards to `original` with `service` as `this`. A wrapper installed on top
 * of this one captured this one as *its* original, so it keeps calling in after disposal —
 * that call must pass through, never reroute, and must never delegate to the current
 * property value (which is that later wrapper, so it would recurse).
 *
 * `restore` deactivates the wrapper and restores `original` only while this wrapper is
 * still the current own property, so it never clobbers a wrapper installed later. The
 * own-property read stays here because the service proxy wraps reads: `service[key] ===
 * wrapper` does not prove currentness. Restoration is idempotent.
 */
export function interceptMethod<T extends object, K extends keyof T>(
	service: T,
	key: K,
	wrap: (original: Callable<T[K]>) => Callable<T[K]>,
): () => void {
	const original = service[key] as Callable<T[K]>;
	const replacement = wrap(original);
	const delegate = (target: Callable<T[K]>, args: unknown[]): unknown =>
		Reflect.apply(target, service, args);
	let active = true;
	const wrapper = ((...args: unknown[]): unknown => {
		// A live wrapper must route even when a later wrapper owns the property: the later
		// wrapper calls this one as its original, and skipping the replacement here would
		// silently disable this plugin's routing. Only disposal turns it into a pass-through.
		if (!active) return delegate(original, args);
		return delegate(replacement, args);
	}) as Callable<T[K]>;
	service[key] = wrapper as T[K];
	let restored = false;
	return () => {
		if (restored) return;
		restored = true;
		active = false;
		const descriptor = Object.getOwnPropertyDescriptor(service, key);
		if (descriptor !== undefined && descriptor.value === wrapper)
			service[key] = original as T[K];
	};
}

/**
 * Call `handle(anchor, event)` for a plain left click on an anchor and `preventDefault()`
 * when it returns true.
 *
 * Only a left click without a modifier on an element inside `root` resolves an anchor, so
 * a middle click and a modifier-click keep their browser behaviour. A click that resolves
 * no `a[href]` is ignored. A handler may call `preventDefault()` itself before it can fail
 * and still return `true`; the second call is a no-op, so a routed link never falls through
 * to the browser. An exception from `handle` is not caught: the consumer decides whether a
 * failed claim should be reported. `root` is `undefined` where no document exists
 * (host-side tests), which installs nothing and returns a no-op restore.
 *
 * The returned restore removes the listener and is idempotent.
 */
export function captureLinks(
	root: Document | undefined,
	handle: (anchor: HTMLAnchorElement, event: MouseEvent) => boolean,
): () => void {
	if (root === undefined) return () => {};
	const listener = (event: MouseEvent): void => {
		if (
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}
		const target = event.target;
		if (!(target instanceof Element)) return;
		const anchor = target.closest<HTMLAnchorElement>("a[href]");
		if (anchor === null) return;
		if (handle(anchor, event)) event.preventDefault();
	};
	root.addEventListener("click", listener, true);
	let active = true;
	return () => {
		if (!active) return;
		active = false;
		root.removeEventListener("click", listener, true);
	};
}
