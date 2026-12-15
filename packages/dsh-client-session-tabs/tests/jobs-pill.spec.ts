import type { JobView } from "@deepseek-ai/dsh-api-job-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import {
	JOB_PILL_ACTIVE_AFTER_MS,
	JOB_PILL_ACTIVE_LINGER_MS,
} from "../src/client/jobs-view.ts";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

interface EffectSlot {
	readonly deps: readonly unknown[] | undefined;
	readonly cleanup: (() => void) | undefined;
}

interface TestUi {
	open: boolean;
	setOpen: (value: boolean | ((current: boolean) => boolean)) => void;
	jsx: Mock<(type: unknown, props: unknown) => void>;
	rows: readonly JobView[];
	numbers: number[];
	hookIndex: number;
	effectIndex: number;
	effects: EffectSlot[];
}

const ui = vi.hoisted(() => {
	const state: TestUi = {
		open: false,
		setOpen: (value) => {
			state.open = typeof value === "function" ? value(state.open) : value;
		},
		jsx: vi.fn((_type: unknown, _props: unknown) => {}),
		rows: [],
		numbers: [],
		hookIndex: 0,
		effectIndex: 0,
		effects: [],
	};
	return state;
});

// A minimal hook runtime: state slots survive across renders, and passive
// effects re-run on dependency change so the roster lifecycle is observable.
vi.mock("react", () => ({
	useState: (initial: unknown) => {
		const index = ui.hookIndex++;
		const resolved =
			typeof initial === "function" ? (initial as () => unknown)() : initial;
		if (typeof resolved === "boolean") return [ui.open, ui.setOpen];
		if (ui.numbers[index] === undefined) ui.numbers[index] = resolved as number;
		return [
			ui.numbers[index],
			(value: number | ((current: number) => number)) => {
				ui.numbers[index] =
					typeof value === "function" ? value(ui.numbers[index]) : value;
			},
		];
	},
	useCallback: (callback: unknown) => callback,
	useEffect: (
		effect: () => (() => void) | undefined,
		deps?: readonly unknown[],
	) => {
		const slot = ui.effectIndex++;
		const previous = ui.effects[slot];
		const previousDeps = previous?.deps;
		const unchanged =
			previousDeps !== undefined &&
			deps !== undefined &&
			previousDeps.length === deps.length &&
			previousDeps.every((dep, index) => Object.is(dep, deps[index]));
		if (unchanged) return;
		previous?.cleanup?.();
		const cleanup = effect();
		ui.effects[slot] = {
			deps,
			cleanup: typeof cleanup === "function" ? cleanup : undefined,
		};
	},
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		// edge case: React calls the callback as a bare function; a detached
		// method would already have thrown at this point.
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (...args: unknown[]) => {
		ui.jsx(args[0], args[1]);
		return { type: args[0], props: args[1] };
	},
	Fragment: Symbol.for("react.fragment"),
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "Button",
	IconChevronDownOutlineRegular: "IconChevronDownOutlineRegular",
	IconLayersOutlineRegular: "IconLayersOutlineRegular",
	Menu: "Menu",
	StateDot: "StateDot",
}));

import { SessionJobsPill } from "../src/client/JobsPill.tsx";

const sessionId = "session-a" as SessionId;
const otherSessionId = "session-b" as SessionId;

const job = ({
	id,
	...rest
}: Omit<Partial<JobView>, "id"> & { id: string }): JobView => ({
	kind: "bash",
	label: "pnpm build",
	status: "running",
	startedAt: 68_000,
	output: { total: 0, earliest: 0 },
	...rest,
	id: id as JobView["id"],
});

const textOf = (value: unknown): string => {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map(textOf).join("");
	if (value !== null && typeof value === "object" && "props" in value) {
		const props = (value as { props: { children?: unknown } }).props;
		return textOf(props.children);
	}
	return "";
};

const released = vi.fn();
const watchRows = vi.fn((_session: SessionId) => released);

const rosterSource = {
	getSnapshot: () => ({ rows: { [sessionId]: ui.rows }, observed: {} }),
	subscribe: () => () => {},
};

const renderWith = (jobs: unknown, session: SessionId = sessionId) => {
	ui.hookIndex = 0;
	ui.effectIndex = 0;
	return SessionJobsPill({
		sessionId: session,
		jobs,
		watchRows,
	} as never);
};

const render = () => renderWith(rosterSource);

const unmount = () => {
	for (const slot of [...ui.effects].reverse()) slot.cleanup?.();
	ui.effects = [];
};

const menuProps = () => {
	const call = [...ui.jsx.mock.calls]
		.reverse()
		.find(([type]) => type === "Menu");
	if (call === undefined) throw new Error("no Menu rendered");
	return call[1] as {
		readonly open: boolean;
		readonly onSelect: () => void;
		readonly items: readonly {
			readonly id: string;
			readonly icon: { props: { state?: string } };
			readonly label: unknown;
		}[];
		readonly anchor: {
			props: {
				readonly className?: string;
				readonly onClick: (event: { stopPropagation: () => void }) => void;
				readonly children: readonly {
					props: { className?: string; children?: unknown };
				}[];
			};
		};
	};
};

const pillText = (): string => {
	const props = menuProps();
	return textOf(
		props.anchor.props.children.find(
			(child) => child.props.className === "dsh-tabs-jobs-text",
		),
	);
};

const rowMeta = (index: number): string => {
	const props = menuProps();
	const label = props.items[index].label as {
		props: { children: readonly { props: { className?: string } }[] };
	};
	return textOf(
		label.props.children.find(
			(child) => child.props.className === "dsh-tabs-job-menu-meta",
		),
	);
};

describe("Session jobs pill", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(100_000));
		sessionTabsStore.clear();
		ui.open = false;
		ui.rows = [];
		ui.numbers = [];
		ui.hookIndex = 0;
		ui.effectIndex = 0;
		ui.effects = [];
		ui.jsx.mockClear();
		watchRows.mockClear();
		released.mockClear();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("renders nothing while the session has no jobs", () => {
		expect(render()).toBeNull();
		expect(ui.jsx.mock.calls.some(([type]) => type === "Menu")).toBe(false);
	});

	it("shows the active over total count and one row per job", () => {
		ui.rows = [
			job({ id: "bash-1" }),
			job({ id: "bash-2", status: "completed", finishedAt: 90_000 }),
		];

		render();

		const props = menuProps();
		expect(pillText()).toBe("1/2 jobs");
		// the marker keeps the pill's geometry and ink above the host Button's rules
		expect(props.anchor.props.className).toBe("dsh-tabs-jobs-pill dsh-pin");
		expect(props.items).toHaveLength(2);
		expect(props.items[0].id).toBe("bash-1");
		expect(props.items[0].icon.props.state).toBe("ongoing");
		expect(props.items[1].icon.props.state).toBe("done");
		expect(rowMeta(0)).toBe("bash · 32s · running");
		expect(rowMeta(1)).toBe("bash · 22s · completed");
	});

	it("keeps finished jobs visible with the plain total", () => {
		ui.rows = [
			job({
				id: "bash-1",
				status: "failed",
				finishedAt: 90_000,
				detail: "exit code: 2",
			}),
		];

		render();

		expect(pillText()).toBe("1 job");
		expect(menuProps().items[0].icon.props.state).toBe("error");
		expect(rowMeta(0)).toBe("bash · 22s · exit code: 2");
	});

	it("shows a live job only after the entry delay and counts it through the linger", () => {
		const done = job({
			id: "bash-2",
			status: "completed",
			finishedAt: 90_000,
		});
		ui.rows = [job({ id: "bash-1", startedAt: 100_000 }), done];

		render();
		expect(pillText()).toBe("1 job");
		expect(menuProps().items).toHaveLength(1);

		vi.advanceTimersByTime(JOB_PILL_ACTIVE_AFTER_MS);
		render();
		expect(pillText()).toBe("1/2 jobs");

		ui.rows = [
			job({
				id: "bash-1",
				status: "completed",
				startedAt: 100_000,
				finishedAt: 100_500,
			}),
			done,
		];
		render();
		expect(pillText()).toBe("1/2 jobs");

		vi.advanceTimersByTime(JOB_PILL_ACTIVE_LINGER_MS);
		render();
		expect(pillText()).toBe("2 jobs");
	});

	it("never renders the pill for a job removed inside the entry delay", () => {
		ui.rows = [job({ id: "bash-1", startedAt: 100_000 })];

		expect(render()).toBeNull();
		expect(ui.jsx.mock.calls.some(([type]) => type === "Menu")).toBe(false);

		vi.advanceTimersByTime(JOB_PILL_ACTIVE_AFTER_MS - 1);
		ui.rows = [];
		render();
		expect(ui.jsx.mock.calls.some(([type]) => type === "Menu")).toBe(false);
	});

	it("keeps a visible roster stable when a short job comes and goes", () => {
		const settled = job({
			id: "bash-1",
			status: "completed",
			startedAt: 0,
			finishedAt: 100,
		});
		ui.rows = [settled, job({ id: "bash-2", startedAt: 100_000 })];

		render();
		expect(pillText()).toBe("1 job");
		expect(menuProps().items.map((item) => item.id)).toEqual(["bash-1"]);

		vi.advanceTimersByTime(JOB_PILL_ACTIVE_AFTER_MS - 1);
		ui.rows = [settled];
		render();
		expect(pillText()).toBe("1 job");
		expect(menuProps().items.map((item) => item.id)).toEqual(["bash-1"]);
	});

	it("samples the real clock on the first frame after a session switch", () => {
		let rosterSession: SessionId = sessionId;
		let rosterRows: readonly JobView[] = [];
		const source = {
			getSnapshot: () => ({
				rows: { [rosterSession]: rosterRows },
				observed: {},
			}),
			subscribe: () => () => {},
		};

		// The pill stays mounted across sessions; its `now` state is old when the
		// next session's roster arrives.
		renderWith(source, sessionId);
		vi.setSystemTime(new Date(400_000));
		rosterSession = otherSessionId;
		rosterRows = [
			job({ id: "bash-1", startedAt: 100_000 }),
			job({ id: "bash-2", status: "completed", startedAt: 0, finishedAt: 100 }),
		];
		renderWith(source, otherSessionId);

		expect(pillText()).toBe("1/2 jobs");
	});

	it("arms the entry boundary timer for a lone live job", () => {
		ui.rows = [job({ id: "bash-1", startedAt: 100_000 })];
		expect(render()).toBeNull();
		expect(vi.getTimerCount()).toBe(1);

		vi.advanceTimersByTime(JOB_PILL_ACTIVE_AFTER_MS);
		render();
		expect(menuProps().items.map((item) => item.id)).toEqual(["bash-1"]);
	});

	it("opens the session's native view when a job row is chosen", () => {
		const openNative = vi
			.spyOn(sessionTabsStore, "openNative")
			.mockImplementation(() => {});
		ui.rows = [job({ id: "bash-1" })];

		render();
		menuProps().onSelect();

		expect(openNative).toHaveBeenCalledTimes(1);
		expect(ui.open).toBe(false);
	});

	it("renders a roster whose snapshot methods are prototype methods", () => {
		class PrototypeRoster {
			readonly #rows = [job({ id: "bash-1" })];

			getSnapshot() {
				return { rows: { [sessionId]: this.#rows }, observed: {} };
			}

			subscribe(_listener: () => void) {
				return () => {};
			}
		}

		expect(() => renderWith(new PrototypeRoster())).not.toThrow();
		expect(pillText()).toBe("1 job");
	});

	it("samples the clock when the menu opens instead of reusing the mount sample", () => {
		ui.rows = [job({ id: "bash-1" })];
		render();
		expect(rowMeta(0)).toBe("bash · 32s · running");

		vi.setSystemTime(new Date(200_000));
		ui.open = true;
		render();
		// The state update from the effect is what React would apply next.
		render();
		expect(rowMeta(0)).toBe("bash · 2m 12s · running");

		vi.advanceTimersByTime(1_000);
		render();
		expect(rowMeta(0)).toBe("bash · 2m 13s · running");
	});

	it("closes the menu when the roster empties instead of reopening it later", () => {
		ui.rows = [job({ id: "bash-1" })];
		render();
		menuProps().anchor.props.onClick({ stopPropagation: () => {} });
		render();
		expect(menuProps().open).toBe(true);

		ui.rows = [];
		render();
		expect(ui.open).toBe(false);

		ui.rows = [job({ id: "bash-1" })];
		render();
		expect(menuProps().open).toBe(false);
	});

	it("holds the roster for the shown session and releases it on switch and unmount", () => {
		ui.rows = [job({ id: "bash-1" })];
		render();
		expect(watchRows).toHaveBeenCalledWith(sessionId);

		renderWith(rosterSource, otherSessionId);
		expect(released).toHaveBeenCalledTimes(1);
		expect(watchRows).toHaveBeenLastCalledWith(otherSessionId);

		unmount();
		expect(released).toHaveBeenCalledTimes(2);
	});
});
