/**
 * The floating match navigator bar: hit count, parent-hop badge, icon controls
 * (older/newer/back/dismiss), keyboard shortcuts, and anchor-relative
 * positioning clamped inside the transcript scrollport.
 */
export interface MatchBarMatchState {
	/** 1-based display position (1 = earliest/oldest match, total = latest/newest). */
	readonly position: number;
	readonly total: number;
	readonly hasMore: boolean;
	readonly canOlder: boolean;
	readonly canNewer: boolean;
	readonly canReturn: boolean;
	/** Only focus the toolbar on initial open so updates never steal focus (R10). */
	readonly focus?: boolean;
}

export interface MatchBarActions {
	readonly older: () => void;
	readonly newer: () => void;
	readonly back: () => void;
	readonly dismiss: () => void;
}

const GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 12;

const ICONS = {
	up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"/></svg>',
	down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
	back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
	close:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
} as const;

export class MatchBar {
	private element: HTMLDivElement | undefined;
	private anchor: Element | undefined;
	private scroller: Element | undefined;
	private rafId: number | undefined;
	private tracking = false;

	constructor(private readonly actions: MatchBarActions) {}

	/** Show the current hit count and icon controls. */
	showMatches(state: MatchBarMatchState): void {
		const isNew = this.element === undefined;
		const element = this.ensure();
		element.setAttribute("role", "toolbar");
		element.setAttribute("aria-label", "Reference matches");
		element.replaceChildren();

		const count = document.createElement("span");
		count.className = "dsh-session-ref-count";
		count.textContent = `${state.position} / ${state.total}${state.hasMore ? "+" : ""}`;
		element.append(count);

		const divider = document.createElement("span");
		divider.className = "dsh-session-ref-divider";
		divider.setAttribute("aria-hidden", "true");
		element.append(divider);

		element.append(
			this.iconButton(
				ICONS.up,
				"Previous match (older, ↑ / Shift+Enter)",
				!state.canOlder,
				() => this.actions.older(),
			),
			this.iconButton(
				ICONS.down,
				"Next match (newer, ↓ / Enter)",
				!state.canNewer,
				() => this.actions.newer(),
			),
		);

		if (state.canReturn) {
			element.append(
				this.iconButton(ICONS.back, "Back to original link", false, () =>
					this.actions.back(),
				),
			);
		}

		element.append(this.closeButton());
		this.updatePosition();
		if (state.focus === true || isNew) this.focus();
	}

	/** Show a notice instead of match controls. */
	showMessage(message: string): void {
		this.stopTracking();
		const isNew = this.element === undefined;
		const element = this.ensure();
		element.setAttribute("role", "status");
		element.setAttribute("aria-label", "Reference match notice");
		element.replaceChildren();

		const text = document.createElement("span");
		text.className = "dsh-session-ref-message";
		text.textContent = message;
		element.append(text, this.closeButton());
		if (isNew) {
			element.style.top = `${VIEWPORT_MARGIN_PX}px`;
			element.style.left = "50%";
			element.style.transform = "translateX(-50%)";
			this.focus();
		}
	}

	/** Anchor the bar near `anchor` and follow scrolling inside `scroller` (R13a). */
	positionAt(anchor: Element, scroller: Element | undefined): void {
		if (this.scroller !== scroller) {
			this.stopTracking();
		}
		this.anchor = anchor;
		this.scroller = scroller;
		this.startTracking();
		this.updatePosition();
	}

	/** Remove the bar, its keyboard listener and scroll tracking. */
	dismiss(): void {
		this.stopTracking();
		this.anchor = undefined;
		this.scroller = undefined;
		if (this.element !== undefined) {
			this.element.removeEventListener("keydown", this.onKeyDown);
			this.element.remove();
			this.element = undefined;
		}
	}

	/** Remove the bar and its listeners; idempotent. */
	dispose(): void {
		this.dismiss();
	}

	private ensure(): HTMLDivElement {
		if (this.element === undefined) {
			const element = document.createElement("div");
			element.className = "dsh-session-ref-bar";
			element.tabIndex = -1;
			element.addEventListener("keydown", this.onKeyDown);
			document.body.append(element);
			this.element = element;
		}
		return this.element;
	}

	private iconButton(
		svg: string,
		label: string,
		disabled: boolean,
		action: () => void,
	): HTMLButtonElement {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "dsh-session-ref-button";
		button.innerHTML = svg;
		button.title = label;
		button.setAttribute("aria-label", label);
		button.disabled = disabled;
		button.addEventListener("click", action);
		return button;
	}

	private closeButton(): HTMLButtonElement {
		const button = this.iconButton(ICONS.close, "Dismiss (Esc)", false, () =>
			this.actions.dismiss(),
		);
		button.classList.add("dsh-session-ref-close");
		return button;
	}

	private focus(): void {
		if (this.element !== undefined) {
			this.element.focus({ preventScroll: true });
		}
	}

	private startTracking(): void {
		if (this.tracking) return;
		this.tracking = true;
		this.scroller?.addEventListener("scroll", this.schedulePosition, {
			passive: true,
		});
		window.addEventListener("resize", this.schedulePosition, { passive: true });
	}

	private stopTracking(): void {
		if (!this.tracking) return;
		this.tracking = false;
		this.scroller?.removeEventListener("scroll", this.schedulePosition);
		window.removeEventListener("resize", this.schedulePosition);
		if (this.rafId !== undefined) {
			cancelAnimationFrame(this.rafId);
			this.rafId = undefined;
		}
	}

	private readonly schedulePosition = (): void => {
		if (this.rafId !== undefined) return;
		this.rafId = requestAnimationFrame(() => {
			this.rafId = undefined;
			this.updatePosition();
		});
	};

	private updatePosition(): void {
		const element = this.element;
		const anchor = this.anchor;
		if (element === undefined || anchor === undefined || !anchor.isConnected) {
			return;
		}
		const barRect = element.getBoundingClientRect();
		const width = barRect.width || 160;
		const height = barRect.height || 34;
		const matchRect = anchor.getBoundingClientRect();
		const portRect = this.scroller?.getBoundingClientRect();

		const boundsLeft = Math.max(
			VIEWPORT_MARGIN_PX,
			(portRect?.left ?? 0) + VIEWPORT_MARGIN_PX,
		);
		const boundsRight = Math.min(
			window.innerWidth - VIEWPORT_MARGIN_PX,
			(portRect?.right ?? window.innerWidth) - VIEWPORT_MARGIN_PX,
		);
		const boundsTop = Math.max(
			VIEWPORT_MARGIN_PX,
			(portRect?.top ?? 0) + VIEWPORT_MARGIN_PX,
		);
		const boundsBottom = Math.min(
			window.innerHeight - VIEWPORT_MARGIN_PX,
			(portRect?.bottom ?? window.innerHeight) - VIEWPORT_MARGIN_PX,
		);

		let top: number;
		const inPort = matchRect.bottom > boundsTop && matchRect.top < boundsBottom;
		if (!inPort) {
			// Pin to the top-right edge of the transcript scrollport when scrolled out of view.
			top = boundsTop;
		} else if (matchRect.top - height - GAP_PX >= boundsTop) {
			top = matchRect.top - height - GAP_PX;
		} else {
			top = Math.min(
				boundsBottom - height,
				Math.max(boundsTop, matchRect.bottom + GAP_PX),
			);
		}

		const preferredLeft = inPort
			? matchRect.right - width
			: boundsRight - width;
		const maxLeft = Math.max(boundsLeft, boundsRight - width);
		const left = Math.min(maxLeft, Math.max(boundsLeft, preferredLeft));

		element.style.transform = "none";
		element.style.top = `${Math.round(top)}px`;
		element.style.left = `${Math.round(left)}px`;
	}

	private readonly onKeyDown = (event: KeyboardEvent): void => {
		if (event.defaultPrevented || event.isComposing) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === "Escape") {
			if (event.shiftKey) return;
			event.preventDefault();
			this.actions.dismiss();
			return;
		}
		if (this.element === undefined) return;
		const target = event.target;
		if (
			!(target instanceof Node) ||
			(target !== this.element && !this.element.contains(target))
		) {
			return;
		}
		const onButton =
			target instanceof Element && target.closest("button") !== null;
		if (event.key === "Enter") {
			if (onButton) return;
			event.preventDefault();
			if (event.shiftKey) this.actions.older();
			else this.actions.newer();
			return;
		}
		if (event.key === "ArrowUp") {
			event.preventDefault();
			this.actions.older();
			return;
		}
		if (event.key === "ArrowDown") {
			event.preventDefault();
			this.actions.newer();
		}
	};
}
