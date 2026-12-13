// @vitest-environment happy-dom
import type {
	ISessions,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	revealHiddenAncestors,
	scrollIntoTranscript,
} from "@lukstei/dsh-util/hack/chat-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revealTurn } from "../src/client/reveal.ts";

vi.mock("@lukstei/dsh-util/hack/chat-dom", () => ({
	revealHiddenAncestors: vi.fn(() => true),
	scrollIntoTranscript: vi.fn(),
}));

const revealed = vi.mocked(revealHiddenAncestors);
const scrolled = vi.mocked(scrollIntoTranscript);

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
		callback();
		return 0;
	});
	vi.stubGlobal("CSS", { escape: (value: string) => value });
	revealed.mockClear();
	revealed.mockReturnValue(true);
	scrolled.mockClear();
	document.body.innerHTML = "";
});

/** The conversation root Chat marks with its session id. */
function conversation(session: string, rows: string): string {
	return `<div data-conversation-content data-conversation-session="${session}">${rows}</div>`;
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

interface Harness {
	readonly deps: {
		readonly sessions: ISessions;
		readonly openForeign?: (id: SessionId) => void;
	};
	readonly loadThrough: ReturnType<typeof vi.fn>;
	readonly retain: ReturnType<typeof vi.fn>;
	readonly refresh: ReturnType<typeof vi.fn>;
	readonly release: ReturnType<typeof vi.fn>;
	readonly outline: readonly { turn: number; seq: number }[];
}

/** A sessions service whose single session exposes the given outline. */
function harness(
	outline: readonly { turn: number; seq: number }[] = [{ turn: 4, seq: 40 }],
): Harness {
	const loadThrough = vi.fn(async () => {});
	const release = vi.fn();
	const retain = vi.fn(() => {
		const reference = {
			sessionId: "s1" as SessionId,
			ready: Promise.resolve(undefined),
			binding: {
				session: {
					projections: {
						faceOf: () => ({ getSnapshot: () => outline }),
					},
					loadThrough,
				},
			},
			release,
		};
		return reference as unknown as SessionReference;
	});
	const refresh = vi.fn(async () => {});
	const sessions = {
		retain,
		refreshProjections: refresh,
	} as unknown as ISessions;
	return { deps: { sessions }, loadThrough, retain, refresh, release, outline };
}

describe("revealTurn", () => {
	it("pages the turn in, reveals the row, and centers it twice", async () => {
		const h = harness([
			{ turn: 3, seq: 30 },
			{ turn: 4, seq: 40 },
		]);
		document.body.innerHTML = conversation(
			"s1",
			'<div id="row" data-chat-turn="4"></div>',
		);
		const row = document.getElementById("row") as HTMLElement;

		const pending = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(await pending).toBe("shown");
		expect(h.loadThrough).toHaveBeenCalledWith(40);
		expect(revealed).toHaveBeenCalledWith(row);
		expect(scrolled).toHaveBeenCalledTimes(2);
		expect(scrolled).toHaveBeenLastCalledWith(row);
		expect(row.getAttribute("data-sidecar-jump-target")).toBe("");
		expect(h.release).toHaveBeenCalledOnce();
	});

	it("refreshes the projections once when the outline is not loaded yet", async () => {
		const h = harness([]);
		// First read misses, the refresh brings the turn.
		let reads = 0;
		h.retain.mockImplementation(() => {
			const reference = {
				ready: Promise.resolve(undefined),
				binding: {
					session: {
						projections: {
							faceOf: () => ({
								getSnapshot: () => {
									reads += 1;
									return reads === 1 ? undefined : [{ turn: 4, seq: 40 }];
								},
							}),
						},
						loadThrough: h.loadThrough,
					},
				},
				release: h.release,
			};
			return reference as unknown as SessionReference;
		});
		document.body.innerHTML = conversation(
			"s1",
			'<div data-chat-turn="4"></div>',
		);

		const pending = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(await pending).toBe("shown");
		expect(h.refresh).toHaveBeenCalledWith("s1");
		expect(h.loadThrough).toHaveBeenCalledWith(40);
	});

	it("reports an entry with no outline row without touching the transcript", async () => {
		const h = harness([{ turn: 3, seq: 30 }]);

		const shown = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 9,
		});

		expect(shown).toBe("not-found");
		expect(h.loadThrough).not.toHaveBeenCalled();
		expect(scrolled).not.toHaveBeenCalled();
		expect(h.release).toHaveBeenCalledOnce();
	});

	it("waits for the row while a window mounts, then lands", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		const pending = revealTurn(h.deps, "s2" as SessionId, {
			session: "s2",
			turn: 4,
		});
		// Past the retry that asks the loader again once the window has settled.
		await vi.advanceTimersByTimeAsync(7 * 200);
		document.body.innerHTML = conversation(
			"s2",
			'<div data-chat-turn="4"></div>',
		);
		await vi.advanceTimersByTimeAsync(200);

		expect(await pending).toBe("shown");
		// The loader is asked once more after the window's own opening settled.
		expect(h.loadThrough).toHaveBeenCalledTimes(2);
	});

	it("gives up after its attempt budget", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);

		const pending = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(16 * 200);

		expect(await pending).toBe("not-found");
		expect(scrolled).not.toHaveBeenCalled();
	});

	it("opens a carried entry's session before reading its outline", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		const openForeign = vi.fn();
		document.body.innerHTML = conversation(
			"s1",
			'<div data-chat-turn="4"></div>',
		);

		const pending = revealTurn(
			{ sessions: h.deps.sessions, openForeign },
			"s2" as SessionId,
			{ session: "s1", turn: 4 },
		);
		await vi.advanceTimersByTimeAsync(0);

		expect(await pending).toBe("shown");
		expect(openForeign).toHaveBeenCalledWith("s1");
		expect(openForeign.mock.invocationCallOrder[0]).toBeLessThan(
			h.retain.mock.invocationCallOrder[0],
		);
	});

	it("ignores a turn of another session mounted beside this one", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		document.body.innerHTML =
			conversation("s0", '<div id="other" data-chat-turn="4"></div>') +
			conversation("s1", '<div id="own" data-chat-turn="4"></div>');
		const own = document.getElementById("own") as HTMLElement;

		const pending = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(await pending).toBe("shown");
		expect(revealed).toHaveBeenCalledWith(own);
		expect(scrolled).toHaveBeenLastCalledWith(own);
	});

	it("keeps a carried entry inert on a surface without windows", async () => {
		const h = harness();

		const shown = await revealTurn(h.deps, "s2" as SessionId, {
			session: "s1",
			turn: 4,
		});

		expect(shown).toBe("not-found");
		expect(h.retain).not.toHaveBeenCalled();
	});

	it("does not navigate twice: the newest jump wins", async () => {
		const h = harness([
			{ turn: 4, seq: 40 },
			{ turn: 5, seq: 50 },
		]);
		document.body.innerHTML = conversation(
			"s1",
			'<div id="row-5" data-chat-turn="5"></div>',
		);
		const row = document.getElementById("row-5") as HTMLElement;

		const first = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);
		const second = revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 5,
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(await second).toBe("shown");
		await vi.advanceTimersByTimeAsync(400);

		expect(await first).toBe("superseded");
		// Only the newest jump scrolled, and it scrolled its own row twice.
		expect(scrolled).toHaveBeenCalledTimes(2);
		expect(scrolled.mock.calls.every(([anchor]) => anchor === row)).toBe(true);
		expect(row.hasAttribute("data-sidecar-jump-target")).toBe(true);
		await vi.advanceTimersByTimeAsync(1_400);
		expect(row.hasAttribute("data-sidecar-jump-target")).toBe(false);
	});

	it("ignores a turn that no transcript can hold", async () => {
		const h = harness();
		expect(
			await revealTurn(h.deps, "s1" as SessionId, { session: "s1", turn: 0 }),
		).toBe("not-found");
		expect(h.retain).not.toHaveBeenCalled();
	});

	it("reports a host failure with its cause instead of pretending the turn is gone", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		h.loadThrough.mockRejectedValueOnce(new Error("transport down"));
		document.body.innerHTML = conversation(
			"s1",
			'<div data-chat-turn="4"></div>',
		);
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});

		const outcome = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});

		expect(outcome).toBe("failed");
		expect(logged).toHaveBeenCalledWith(
			"Sidecar could not show the turn",
			expect.objectContaining({ message: "transport down" }),
		);
		expect(h.release).toHaveBeenCalledOnce();
	});

	it("prefers the copy of the session that is on screen", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		document.body.innerHTML =
			conversation("s1", '<div id="preview" data-chat-turn="4"></div>') +
			conversation("s1", '<div id="main" data-chat-turn="4"></div>');
		const preview = document.getElementById("preview") as HTMLElement;
		const main = document.getElementById("main") as HTMLElement;
		// The board preview is mounted but laid out off-screen.
		preview.getBoundingClientRect = () =>
			({ top: -400, width: 100, height: 20 }) as DOMRect;
		main.getBoundingClientRect = () =>
			({ top: 120, width: 100, height: 20 }) as DOMRect;

		const outcome = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(outcome).toBe("shown");
		expect(revealed).toHaveBeenCalledWith(main);
		expect(scrolled).toHaveBeenLastCalledWith(main);
	});

	it("scrolls to the user input even when the agent answer is on screen", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		document.body.innerHTML = conversation(
			"s1",
			'<div id="cmd" data-chat-turn="4" data-chat-flow-kind="command"></div>' +
				'<div id="user" data-chat-turn="4" data-chat-flow-kind="user"></div>' +
				'<div id="process" data-chat-turn="4" data-chat-flow-kind="turn-process"></div>' +
				'<div id="answer" data-chat-turn="4" data-chat-flow-kind="assistant-step"></div>',
		);
		const user = document.getElementById("user") as HTMLElement;
		const answer = document.getElementById("answer") as HTMLElement;
		user.getBoundingClientRect = () =>
			({ top: -300, width: 100, height: 20 }) as DOMRect;
		answer.getBoundingClientRect = () =>
			({ top: 120, width: 100, height: 200 }) as DOMRect;

		const outcome = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(outcome).toBe("shown");
		expect(revealed).toHaveBeenCalledWith(user);
		expect(scrolled).toHaveBeenLastCalledWith(user);
		expect(user.hasAttribute("data-sidecar-jump-target")).toBe(true);
		expect(answer.hasAttribute("data-sidecar-jump-target")).toBe(false);
	});

	it("falls back to steering input when a turn has no user row", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		document.body.innerHTML = conversation(
			"s1",
			'<div id="trigger" data-chat-turn="4" data-chat-flow-kind="turn-trigger"></div>' +
				'<div id="steer" data-chat-turn="4" data-chat-flow-kind="steering"></div>' +
				'<div id="answer" data-chat-turn="4" data-chat-flow-kind="assistant-step"></div>',
		);
		const steer = document.getElementById("steer") as HTMLElement;
		const answer = document.getElementById("answer") as HTMLElement;
		answer.getBoundingClientRect = () =>
			({ top: 120, width: 100, height: 200 }) as DOMRect;

		const outcome = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(outcome).toBe("shown");
		expect(scrolled).toHaveBeenLastCalledWith(steer);
	});

	it("picks the on-screen conversation even when its user row is scrolled out of view", async () => {
		const h = harness([{ turn: 4, seq: 40 }]);
		document.body.innerHTML =
			conversation(
				"s1",
				'<div id="preview-user" data-chat-turn="4" data-chat-flow-kind="user"></div>',
			) +
			conversation(
				"s1",
				'<div id="main-user" data-chat-turn="4" data-chat-flow-kind="user"></div>',
			);
		const [previewConv, mainConv] = [
			...document.querySelectorAll<HTMLElement>("[data-conversation-content]"),
		];
		const previewUser = document.getElementById("preview-user") as HTMLElement;
		const mainUser = document.getElementById("main-user") as HTMLElement;
		previewConv.getBoundingClientRect = () =>
			({ top: -900, width: 400, height: 300 }) as DOMRect;
		previewUser.getBoundingClientRect = () =>
			({ top: -850, width: 300, height: 20 }) as DOMRect;
		mainConv.getBoundingClientRect = () =>
			({ top: 0, width: 800, height: 600 }) as DOMRect;
		mainUser.getBoundingClientRect = () =>
			({ top: -200, width: 600, height: 20 }) as DOMRect;

		const outcome = await revealTurn(h.deps, "s1" as SessionId, {
			session: "s1",
			turn: 4,
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(outcome).toBe("shown");
		expect(revealed).toHaveBeenCalledWith(mainUser);
		expect(scrolled).toHaveBeenLastCalledWith(mainUser);
	});
});
