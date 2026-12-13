/**
 * Purpose: Draw the session tabs side panel and its toolbar toggle.
 * Contract:
 * - Inputs: the open preference and roster from the panel store, the sibling slot renderer, and the pane element that measures the width.
 * - Outputs: the section roster in one card, docked beside the pane at a wide workspace and a pop-up over the session at a narrow one; nothing while the panel is closed or no section is registered.
 * - Errors: Never throws.
 */
import {
	Button,
	IconFlatListOutlineRegular,
	isBehindModal,
	MenuSurface,
	observeComposition,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { PropsRenderSlots } from "@deepseek-ai/dsh-client-ui-slots";
import {
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useRef,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { sessionPanelStore } from "./panel-store.ts";
import { DOCK_MIN_WIDTH } from "./styles.ts";

/** The docked card has no overlay to dismiss, so a section's `dismissOverlay` does nothing. */
const NOOP = (): void => {};

/** Report to the store whether the pane is wide enough for the docked card. */
function useMeasuredDock(container: RefObject<HTMLDivElement | null>): void {
	// edge case: the ref sits on this component's parent, and React attaches it
	// only after child layout effects ran, so a layout effect would read null.
	useEffect(() => {
		const element = container.current;
		if (element === null) return;
		const measure = (): void => {
			sessionPanelStore.setDocked(element.clientWidth >= DOCK_MIN_WIDTH);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => {
			observer.disconnect();
		};
	}, [container]);
}

/**
 * Close the floating card on Escape, on a pointerdown outside it, and on focus
 * leaving it for anywhere but its toolbar toggle. The toggle counts as inside,
 * so pressing it toggles the panel instead of closing and reopening it. A modal
 * above the page and an input method composing text keep Escape, as does a
 * handler that already took it.
 * @param panel - the card element.
 * @param open - whether the card floats; false detaches the listeners.
 * @param close - closes the panel.
 */
function useFloatingDismissal(
	panel: RefObject<HTMLElement | null>,
	open: boolean,
	close: () => void,
): void {
	useEffect(() => {
		const element = panel.current;
		if (!open || element === null) return;
		const composition = observeComposition(document);
		const inside = (target: EventTarget | null): boolean => {
			if (!(target instanceof Node)) return false;
			if (element.contains(target)) return true;
			// A press on the toolbar toggle is the panel's own show/hide, not a dismissal.
			return (
				target instanceof Element &&
				target.closest("[data-session-panel-toggle]") !== null
			);
		};
		const onPointerDown = (event: PointerEvent): void => {
			if (!inside(event.target)) close();
		};
		const onFocusIn = (event: FocusEvent): void => {
			// The card is a pop-up: focus anywhere else means the reader left it.
			if (!inside(event.target)) close();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || event.defaultPrevented || event.repeat) {
				return;
			}
			if (composition.guards(event) || isBehindModal(element)) return;
			// keeps the host from counting this press towards its "Esc Esc" stop
			event.preventDefault();
			const focused = element.contains(document.activeElement);
			close();
			// the focused control unmounts with the card; the toggle brings it back
			if (focused) {
				document
					.querySelector<HTMLElement>("[data-session-panel-toggle]")
					?.focus();
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("focusin", onFocusIn);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("focusin", onFocusIn);
			document.removeEventListener("keydown", onKeyDown);
			composition.dispose();
		};
	}, [panel, open, close]);
}

/**
 * Toolbar entry that shows or hides the side panel: one icon button that stays
 * pressed while the card shows. Docked, that press is the remembered on/off
 * choice; floating, it lasts only while the pop-up is open.
 */
export function SessionPanelToggle() {
	const { measured, open, sections } = useSyncExternalStore(
		sessionPanelStore.subscribe,
		sessionPanelStore.getSnapshot,
	);
	// The card waits for the measured presentation, so its trigger does too.
	// No section, no panel: the button would open an empty card.
	if (!measured || sections.length === 0) return null;
	const label = open ? "Hide the session panel" : "Show the session panel";
	return (
		<Tooltip label={label} portal>
			<Button
				variant="ghost"
				size="sm"
				className={`dsh-tabs-icon-btn dsh-pin${open ? " is-pressed" : ""}`}
				data-session-panel-toggle
				aria-label="Session panel"
				aria-pressed={open}
				icon={<IconFlatListOutlineRegular size={14} />}
				onClick={() => {
					sessionPanelStore.toggle();
				}}
			/>
		</Tooltip>
	);
}

/** Props of the panel drawn by `SessionTabsView`. */
export interface SessionSidePanelProps {
	readonly renderSlot: PropsRenderSlots<
		"sessionTabs.panel.section" | "sessionTabs.panel.section.actions"
	>["renderSlot"];
	/** The workspace element; its inline size decides between the docked and the floating card. */
	readonly container: RefObject<HTMLDivElement | null>;
}

/**
 * The panel draws the registration's label as the section title and the
 * section's own body below it, exactly as the native Session panel does, so
 * one section component serves both panels.
 */
export function SessionSidePanel({
	renderSlot,
	container,
}: SessionSidePanelProps) {
	const state = useSyncExternalStore(
		sessionPanelStore.subscribe,
		sessionPanelStore.getSnapshot,
	);
	useMeasuredDock(container);
	const { docked } = state;
	const panelRef = useRef<HTMLDivElement>(null);
	const id = useId();
	const close = useCallback(() => {
		sessionPanelStore.setOpen(false);
	}, []);
	useFloatingDismissal(panelRef, state.open && !docked, close);
	if (!state.measured || !state.open || state.sections.length === 0)
		return null;
	const presentation = docked ? "docked" : "overlay";
	const dismissOverlay = docked ? NOOP : close;
	const content = (
		<div className="dsh-tabs-panel-scroll">
			{state.sections.map((section) => {
				const titleId = `${id}-${section.id}`;
				return (
					<section
						key={section.id}
						className="dsh-tabs-panel-section"
						aria-labelledby={titleId}
					>
						<div className="dsh-tabs-panel-head">
							<h2 id={titleId} className="dsh-tabs-panel-title">
								{section.label}
							</h2>
							<div className="dsh-tabs-panel-head-actions">
								{renderSlot(
									"sessionTabs.panel.section.actions",
									{},
									{ entryKey: section.id },
								)}
							</div>
						</div>
						<div className="dsh-tabs-panel-body">
							{renderSlot(
								"sessionTabs.panel.section",
								{ presentation, dismissOverlay },
								{ only: section.id },
							)}
						</div>
					</section>
				);
			})}
		</div>
	);
	// Floating, the card is a pop-up over the session: portaled past the pane's
	// overflow clip and placed by CSS anchor positioning against the toolbar
	// button, the way DSH's dropdowns are. Docked, it keeps its own column.
	if (presentation === "overlay") {
		return createPortal(
			<MenuSurface
				ref={panelRef}
				className="dsh-tabs-panel"
				data-presentation={presentation}
				role="group"
				aria-label="Session panel"
			>
				{content}
			</MenuSurface>,
			document.body,
		);
	}
	return (
		<aside
			ref={panelRef}
			className="dsh-tabs-panel"
			aria-label="Session panel"
			data-presentation={presentation}
		>
			{content}
		</aside>
	);
}
