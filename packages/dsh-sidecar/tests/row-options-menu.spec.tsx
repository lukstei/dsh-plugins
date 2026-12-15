// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface MenuStubProps {
	readonly open: boolean;
	readonly anchor: ReactNode;
	readonly items?: readonly {
		readonly id: string;
		readonly label: ReactNode;
	}[];
	readonly selectedIds?: readonly string[];
	readonly onSelect?: (id: string) => void;
	readonly onClose?: () => void;
}

const menu = vi.hoisted(() => ({
	props: null as MenuStubProps | null,
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	IconSettingsOutlineRegular: ({ size }: { size?: number }) => (
		<span data-icon="settings" data-size={size} />
	),
	Menu: (props: MenuStubProps) => {
		menu.props = props;
		return (
			<>
				{props.anchor}
				{props.open ? (
					<div role="menu">
						{(props.items ?? []).map((item) => (
							<button
								key={item.id}
								type="button"
								role="menuitem"
								data-selected={
									props.selectedIds?.includes(item.id) === true ? "" : undefined
								}
								onClick={() => props.onSelect?.(item.id)}
							>
								{item.label}
							</button>
						))}
					</div>
				) : null}
			</>
		);
	},
}));

import { SidecarOptionsButton } from "../src/client/RowOptionsMenu.tsx";
import { setRowVisible } from "../src/client/row-visibility.ts";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	localStorage.clear();
	setRowVisible("commits", true);
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	menu.props = null;
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	menu.props = null;
});

function render(): void {
	act(() => {
		root.render(<SidecarOptionsButton />);
	});
}

function optionsButton(): HTMLButtonElement {
	const button = container.querySelector<HTMLButtonElement>(
		".dsh-sidecar-options-button",
	);
	if (button === null) throw new Error("missing the options button");
	return button;
}

function menuRows(): readonly HTMLButtonElement[] {
	return [
		...container.querySelectorAll<HTMLButtonElement>(
			'[role="menu"] button[role="menuitem"]',
		),
	];
}

const press = (element: HTMLElement): void => {
	act(() => element.click());
};

describe("SidecarOptionsButton", () => {
	it("renders one tiny options button and no menu until it is pressed", () => {
		render();

		const button = optionsButton();
		expect(button.getAttribute("aria-haspopup")).toBe("menu");
		expect(button.getAttribute("aria-expanded")).toBe("false");
		expect(button.getAttribute("aria-label")).toBe("Timeline options");
		expect(button.querySelector('[data-icon="settings"]')).not.toBeNull();
		expect(container.querySelectorAll("button")).toHaveLength(1);
		expect(container.querySelector('[role="menu"]')).toBeNull();
	});

	it("lists every switchable kind with the state it shows", () => {
		render();
		press(optionsButton());

		expect(optionsButton().getAttribute("aria-expanded")).toBe("true");
		expect(menuRows().map((row) => row.textContent)).toEqual([
			"Commits, shown",
		]);
		expect(menuRows()[0]?.hasAttribute("data-selected")).toBe(true);

		// A choice made elsewhere reaches the open menu without reopening it.
		act(() => setRowVisible("commits", false));

		expect(menuRows().map((row) => row.textContent)).toEqual([
			"Commits, hidden",
		]);
		expect(menuRows()[0]?.hasAttribute("data-selected")).toBe(false);
	});

	it("switches a kind off, stores the choice and keeps the menu open", () => {
		render();
		press(optionsButton());

		press(menuRows()[0] as HTMLElement);

		expect(
			JSON.parse(localStorage.getItem("dsh-sidecar:rows:v1") ?? ""),
		).toEqual({ commits: false });
		expect(optionsButton().getAttribute("aria-expanded")).toBe("true");
		expect(menuRows().map((row) => row.textContent)).toEqual([
			"Commits, hidden",
		]);
	});

	it("closes when the menu reports a dismissal", () => {
		render();
		press(optionsButton());

		act(() => menu.props?.onClose?.());

		expect(optionsButton().getAttribute("aria-expanded")).toBe("false");
		expect(container.querySelector('[role="menu"]')).toBeNull();
	});

	it("closes on a second press of the button", () => {
		render();

		press(optionsButton());
		press(optionsButton());

		expect(optionsButton().getAttribute("aria-expanded")).toBe("false");
	});
});
