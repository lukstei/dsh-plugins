import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	codeBlockProps: null as unknown,
	markdownTextProps: null as unknown,
	markdownDelegateProps: null as unknown,
	open: vi.fn(),
	jsxCalls: [] as Array<[unknown, unknown, unknown]>,
	codeContainer: null as unknown,
	overlayState: new Map<string, unknown>(),
}));

let effectCallback: (() => void) | null = null;
const effectCallbacks: Array<() => void> = [];
let stateIndex = 0;
let refIndex = 0;
const stateSlots: unknown[] = [];
const refSlots: Array<{ current: unknown }> = [];
const stateSetters: Array<(val: unknown) => void> = [];

vi.mock("react", () => ({
	Component: class {},
	createContext: () => ({ Provider: () => null }),
	useContext: () => ({}),
	useMemo: (factory: () => unknown) => factory(),
	useRef: (val: unknown) => {
		const index = refIndex++;
		if (refSlots.length <= index) {
			refSlots[index] = { current: val };
		}
		return refSlots[index];
	},
	useState: (initial: unknown) => {
		const index = stateIndex++;
		if (index === 0) refIndex = 0;
		if (stateSlots.length <= index) {
			stateSlots[index] = initial;
			stateSetters[index] = (val: unknown) => {
				stateSlots[index] =
					typeof val === "function"
						? (val as (prev: unknown) => unknown)(stateSlots[index])
						: val;
			};
		}
		return [stateSlots[index], stateSetters[index]];
	},
	useEffect: (fn: () => void) => {
		effectCallback = fn;
		effectCallbacks.push(fn);
	},
	useSyncExternalStore: (_sub: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (type: unknown, props: unknown, key: unknown) => {
		mocks.jsxCalls.push([type, props, key]);
		if (type === "CodeBlock") {
			mocks.codeBlockProps = props;
			const contentRef = (props as { contentRef?: { current: unknown } })
				.contentRef;
			if (contentRef !== undefined && mocks.codeContainer !== null) {
				contentRef.current = mocks.codeContainer;
			}
		}
		if (type === "MarkdownText") {
			mocks.markdownTextProps = props;
		}
		if (type === "MarkdownDelegateProvider") {
			mocks.markdownDelegateProps = props;
		}
		if (typeof type === "function") {
			return (type as (p: unknown) => unknown)(props);
		}
		return { type, props };
	},
	Fragment: Symbol.for("react.fragment"),
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "Button",
	CodeBlock: "CodeBlock",
	IconCheckOutlineRegular: "IconCheckOutlineRegular",
	IconChevronDownOutlineRegular: "IconChevronDownOutlineRegular",
	IconChevronLeftOutlineRegular: "IconChevronLeftOutlineRegular",
	IconCloseOutlineRegular: "IconCloseOutlineRegular",
	IconCompareSplitOutlineRegular: "IconCompareSplitOutlineRegular",
	IconCopyOutlineRegular: "IconCopyOutlineRegular",
	IconDeliverDocRegular: "IconDeliverDocRegular",
	IconFullscreenOutlineRegular: "IconFullscreenOutlineRegular",
	IconRightUpOutlineRegular: "IconRightUpOutlineRegular",
	languageForPath: vi.fn((path: string) => {
		if (path.endsWith(".ts")) return "typescript";
		if (path.endsWith(".py")) return "python";
		return undefined;
	}),
	MarkdownDelegateProvider: "MarkdownDelegateProvider",
	MarkdownText: "MarkdownText",
	Menu: "Menu",
	StateDot: "StateDot",
	Tag: "Tag",
	Tooltip: "Tooltip",
	writeClipboard: () => Promise.resolve(true),
}));

vi.mock("../src/client/session-tabs-store.ts", () => ({
	sessionTabsStore: {
		subscribe: () => () => {},
		getSnapshot: () => ({
			overlays: mocks.overlayState,
			overlayStacks: new Map(),
		}),
		closeOverlay: vi.fn(),
		open: (...args: unknown[]) => mocks.open(...args),
		updateFileOverlayFullPath: vi.fn(),
		updateFileOverlayContents: vi.fn(),
	},
}));

vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: "QuoteSource",
}));

import {
	overlayFileCandidates,
	resolveOverlayFilePath,
	syncLinkedLineHighlight,
	TabOverlayContent,
} from "../src/client/SessionTabs.tsx";

describe("TabOverlayContent code file preview", () => {
	const hostSessionId = "session-host" as SessionId;

	beforeEach(() => {
		mocks.jsxCalls = [];
		mocks.codeContainer = null;
		mocks.codeBlockProps = null;
		mocks.markdownTextProps = null;
		mocks.markdownDelegateProps = null;
		mocks.open.mockClear();
		mocks.overlayState.clear();
		effectCallback = null;
		effectCallbacks.length = 0;
		stateIndex = 0;
		refIndex = 0;
		stateSlots.length = 0;
		refSlots.length = 0;
		stateSetters.length = 0;
	});

	it("renders the generic factory with nonempty props under its host session binding", () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "slot",
			slotName: "split.props-test",
			props: { query: "inspector", options: { line: 12 } },
			title: "Inspector",
		});
		const renderFactorySlot = vi.fn(() => null);
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot,
			readFile: vi.fn(),
			readBytes: vi.fn(),
			openInSidebar: vi.fn(),
		} as never);
		expect(renderFactorySlot).toHaveBeenCalledExactlyOnceWith(
			"split.props-test",
			{ query: "inspector", options: { line: 12 } },
		);
	});

	it("renders CodeBlock with syntax highlighting language hint for code files", async () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "src/main.ts",
			ownerSessionId: hostSessionId,
			address: "dsh-resource://file/session/session-host/src/main.ts",
			title: "main.ts",
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: 'const greeting = "hello";',
				lines: 1,
				offset: 1,
				eof: true,
			},
		}));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		expect(effectCallback).toBeDefined();
		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		expect(mocks.codeBlockProps).toBeDefined();
		const props = mocks.codeBlockProps as {
			code: string;
			lang: string;
			lineNumbers: boolean;
			streaming: boolean;
			toolbarLabels: {
				codeLabel: string;
				wrapLabel: string;
				unwrapLabel: string;
			};
		};
		expect(props.code).toBe('const greeting = "hello";');
		expect(props.lang).toBe("typescript");
		expect(props.lineNumbers).toBe(true);
		expect(props.streaming).toBe(false);
		expect(props.toolbarLabels).toEqual({
			codeLabel: "Code",
			wrapLabel: "Wrap",
			unwrapLabel: "Unwrap",
		});
	});

	it("renders MarkdownText for markdown documents", async () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "docs/README.md",
			ownerSessionId: hostSessionId,
			address: "dsh-resource://file/session/session-host/docs/README.md",
			title: "README.md",
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: "# Heading",
				lines: 1,
				offset: 1,
				eof: true,
			},
		}));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		expect(mocks.markdownTextProps).toBeDefined();
		const props = mocks.markdownTextProps as { text: string };
		expect(props.text).toBe("# Heading");
	});

	it("renders CodeBlock when markdown overlay has source: true", async () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "docs/README.md",
			ownerSessionId: hostSessionId,
			address: "dsh-resource://file/session/session-host/docs/README.md",
			title: "README.md",
			source: true,
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: "# Heading",
				lines: 1,
				offset: 1,
				eof: true,
			},
		}));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		expect(mocks.markdownTextProps).toBeNull();
		expect(mocks.codeBlockProps).toMatchObject({ code: "# Heading" });
	});

	it("keys the file view by address so another file never reuses its state", () => {
		const address = "dsh-resource://file/session/session-host/src/main.ts";
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "src/main.ts",
			ownerSessionId: hostSessionId,
			address,
			title: "main.ts",
		});

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: vi.fn() as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		const fileView = mocks.jsxCalls.find(
			([type]) => (type as { name?: string }).name === "FileOverlay",
		);
		expect(fileView?.[2]).toBe(address);
	});

	it("highlights and scrolls a linked line in Markdown source mode", async () => {
		const address = "dsh-resource://file/session/session-host/docs/README.md";
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "docs/README.md",
			ownerSessionId: hostSessionId,
			address,
			title: "README.md",
			source: true,
			line: 2,
			endLine: 2,
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: "# one\n# two\n# three",
				lines: 3,
				offset: 1,
				eof: true,
			},
		}));
		const rows = Array.from({ length: 3 }, () => {
			const classes = new Set<string>();
			return {
				classes,
				scrollIntoView: vi.fn(),
				classList: {
					contains: (name: string) => classes.has(name),
					add: (name: string) => classes.add(name),
					remove: (name: string) => classes.delete(name),
				},
			};
		});

		const render = () => {
			stateIndex = 0;
			TabOverlayContent({
				sessionId: hostSessionId,
				hostSessionId,
				useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
				useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
				useSessions: vi.fn((sel) => sel({ byId: {} })),
				renderFactorySlot: vi.fn(),
				readFile: readFile as never,
				readBytes: vi.fn() as never,
				openInSidebar: vi.fn(),
			} as never);
		};

		render();
		effectCallbacks.at(-1)?.();
		await new Promise((r) => setTimeout(r, 10));

		mocks.codeContainer = { querySelectorAll: () => rows };
		render();
		effectCallbacks.at(-2)?.();

		expect(rows[1].classes.has("dsh-tabs-linked-line")).toBe(true);
		expect(rows[0].classes.has("dsh-tabs-linked-line")).toBe(false);
		expect(rows[1].scrollIntoView).toHaveBeenCalledOnce();

		effectCallbacks.at(-2)?.();
		expect(rows[1].scrollIntoView).toHaveBeenCalledOnce();
	});

	it.each([
		{ path: "index.ts", sourceMode: false, kind: "code" },
		{ path: "README.md", sourceMode: false, kind: "markdown" },
		{ path: "README.md", sourceMode: true, kind: "code" },
	])(
		"declares $path as a $kind quote source for the host session",
		async ({ path, sourceMode, kind }) => {
			mocks.overlayState.set(hostSessionId, {
				kind: "file",
				path,
				ownerSessionId: "session-owner",
				address: `dsh-resource://file/session/session-host/${path}`,
				title: path,
				...(sourceMode ? { source: true } : undefined),
			});
			const readFile = vi.fn(async () => ({
				ok: true as const,
				value: { text: "# Heading", lines: 1, offset: 1, eof: true },
			}));
			const inputActions = {};
			const render = () => {
				stateIndex = 0;
				TabOverlayContent({
					sessionId: hostSessionId,
					hostSessionId,
					useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
					useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
					useSessions: vi.fn((sel) =>
						sel({
							byId: {
								[hostSessionId]: { cwd: "/host" },
								"session-owner": { cwd: "/owner" },
							},
						}),
					),
					renderFactorySlot: vi.fn(),
					readFile: readFile as never,
					readBytes: vi.fn() as never,
					openInSidebar: vi.fn(),
					inputActions,
				} as never);
			};

			render();
			effectCallback?.();
			await new Promise((r) => setTimeout(r, 10));
			render();

			const found = mocks.jsxCalls.find(([type]) => type === "QuoteSource");
			expect(found?.[1]).toMatchObject({
				kind,
				path: `/owner/${path}`,
				cwd: "/host",
				inputActions,
			});
		},
	);

	it("resolves absolute and relative Markdown file links cleanly", () => {
		expect(
			resolveOverlayFilePath(
				"/Users/dev/docs/plan.md",
				"/Users/dev/src/app.py",
			),
		).toBe("/Users/dev/src/app.py");
		expect(
			resolveOverlayFilePath("/Users/dev/docs/plan.md", "./notes.md"),
		).toBe("/Users/dev/docs/notes.md");
		expect(
			resolveOverlayFilePath("/Users/dev/docs/plan.md", "../src/app.py"),
		).toBe("/Users/dev/src/app.py");
		expect(resolveOverlayFilePath("docs/nested/plan.md", "../sibling.md")).toBe(
			"docs/sibling.md",
		);
		expect(resolveOverlayFilePath("plan.md", "../outside.md")).toBe(
			"../outside.md",
		);
		expect(
			resolveOverlayFilePath("C:\\repo\\docs\\plan.md", "..\\src\\app.ts"),
		).toBe("C:/repo/src/app.ts");
	});

	it("orders Markdown file link candidates document-relative first with workspace-root fallback", () => {
		expect(
			overlayFileCandidates("/repo", "/repo/docs/plan.md", "/abs.ts"),
		).toEqual(["/abs.ts"]);
		expect(
			overlayFileCandidates(
				"/repo",
				"/repo/.agents/scratch/session-1/tracker.md",
				"packages/util-sandbox/src/invocation.ts",
			),
		).toEqual([
			"/repo/.agents/scratch/session-1/packages/util-sandbox/src/invocation.ts",
			"/repo/packages/util-sandbox/src/invocation.ts",
		]);
		// Deduplicates when the open document sits directly in the workspace root
		expect(
			overlayFileCandidates(
				"/repo",
				"/repo/README.md",
				"packages/util-sandbox/src/invocation.ts",
			),
		).toEqual(["/repo/packages/util-sandbox/src/invocation.ts"]);
		// Drops fallback when ownerCwd is absent
		expect(
			overlayFileCandidates(undefined, "/repo/docs/plan.md", "./notes.md"),
		).toEqual(["/repo/docs/notes.md"]);
	});

	it("falls back to workspace root when a document-relative Markdown link does not exist", async () => {
		const scratchDoc = "/repo/.agents/scratch/session-1/tracker.md";
		const workspaceTarget = "/repo/packages/util-sandbox/src/invocation.ts";
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: ".agents/scratch/session-1/tracker.md",
			fullPath: scratchDoc,
			ownerSessionId: hostSessionId,
			address: `dsh-resource://file/session/session-host/${scratchDoc}`,
			title: "tracker.md",
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: "[ref](packages/util-sandbox/src/invocation.ts#L102)",
				lines: 1,
				offset: 1,
				eof: true,
			},
		}));
		const useSessions = vi.fn((sel) =>
			sel({ byId: { [hostSessionId]: { cwd: "/repo" } } }),
		);
		const existing = new Set<string>([
			workspaceTarget,
			"/repo/.agents/scratch/session-1/notes.md",
		]);
		const statFile = vi.fn(async (_sid: SessionId, path: string) =>
			existing.has(path)
				? ({ ok: true as const, value: { absolutePath: path } } as never)
				: ({
						ok: false as const,
						error: {
							code: "workspace-file/not-found",
							message: `no entry at "${path}"`,
						},
					} as never),
		);

		const renderOverlay = () => {
			stateIndex = 0;
			TabOverlayContent({
				sessionId: hostSessionId,
				hostSessionId,
				useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
				useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
				useSessions,
				renderFactorySlot: vi.fn(),
				readFile: readFile as never,
				readBytes: vi.fn() as never,
				statFile: statFile as never,
				openInSidebar: vi.fn(),
			} as never);
		};

		renderOverlay();
		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));
		renderOverlay();

		const delegateProps = mocks.markdownDelegateProps as {
			openFile?: (path: string, options?: { line?: number }) => void;
		};

		// 1. Document-relative miss + workspace-root hit -> opens workspace root file
		delegateProps.openFile?.("packages/util-sandbox/src/invocation.ts", {
			line: 102,
		});
		await new Promise((r) => setTimeout(r, 10));
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address: `dsh-resource://file/session/session-host/${workspaceTarget}`,
				ownerSessionId: hostSessionId,
				path: workspaceTarget,
				line: 102,
				endLine: undefined,
			},
			{ stack: true },
		);
		expect(statFile).toHaveBeenCalledTimes(2);

		// 2. Document-relative hit -> opens relative file with only one stat call
		statFile.mockClear();
		delegateProps.openFile?.("./notes.md");
		await new Promise((r) => setTimeout(r, 10));
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address:
					"dsh-resource://file/session/session-host//repo/.agents/scratch/session-1/notes.md",
				ownerSessionId: hostSessionId,
				path: "/repo/.agents/scratch/session-1/notes.md",
				line: undefined,
				endLine: undefined,
			},
			{ stack: true },
		);
		expect(statFile).toHaveBeenCalledTimes(1);

		// 3. Both miss -> opens RFC 3986 document-relative path
		statFile.mockClear();
		delegateProps.openFile?.("missing.ts");
		await new Promise((r) => setTimeout(r, 10));
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address:
					"dsh-resource://file/session/session-host//repo/.agents/scratch/session-1/missing.ts",
				ownerSessionId: hostSessionId,
				path: "/repo/.agents/scratch/session-1/missing.ts",
				line: undefined,
				endLine: undefined,
			},
			{ stack: true },
		);

		// 4. Absolute path -> opens directly without calling statFile
		statFile.mockClear();
		delegateProps.openFile?.("/abs/file.ts", { line: 5 });
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address: "dsh-resource://file/session/session-host//abs/file.ts",
				ownerSessionId: hostSessionId,
				path: "/abs/file.ts",
				line: 5,
				endLine: undefined,
			},
			{ stack: true },
		);
		expect(statFile).not.toHaveBeenCalled();

		// 5. Non-not-found error on primary -> does not fall back to workspace root
		statFile.mockClear();
		statFile.mockResolvedValueOnce({
			ok: false as const,
			error: {
				code: "workspace-file/not-regular-file",
				message: "is a directory",
			},
		} as never);
		delegateProps.openFile?.("packages/util-sandbox/src/invocation.ts");
		await new Promise((r) => setTimeout(r, 10));
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address:
					"dsh-resource://file/session/session-host//repo/.agents/scratch/session-1/packages/util-sandbox/src/invocation.ts",
				ownerSessionId: hostSessionId,
				path: "/repo/.agents/scratch/session-1/packages/util-sandbox/src/invocation.ts",
				line: undefined,
				endLine: undefined,
			},
			{ stack: true },
		);
		expect(statFile).toHaveBeenCalledTimes(1);
	});

	it("provides MarkdownDelegateProvider.openFile that pushes absolute and relative links with line numbers", async () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "docs/plan.md",
			fullPath: "/repo/docs/plan.md",
			ownerSessionId: hostSessionId,
			address: "dsh-resource://file/session/session-host/docs/plan.md",
			title: "plan.md",
		});

		const readFile = vi.fn(async () => ({
			ok: true as const,
			value: {
				text: "[app](/repo/src/app.py#L19)",
				lines: 1,
				offset: 1,
				eof: true,
			},
		}));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));

		stateIndex = 0;
		TabOverlayContent({
			sessionId: hostSessionId,
			hostSessionId,
			useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
			useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
			useSessions: vi.fn((sel) => sel({ byId: {} })),
			renderFactorySlot: vi.fn(),
			readFile: readFile as never,
			readBytes: vi.fn() as never,
			openInSidebar: vi.fn(),
		} as never);

		const delegateProps = mocks.markdownDelegateProps as {
			openFile?: (path: string, options?: { line?: number }) => void;
		};
		expect(typeof delegateProps?.openFile).toBe("function");

		delegateProps.openFile?.("/repo/src/app.py", { line: 19 });
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address: "dsh-resource://file/session/session-host//repo/src/app.py",
				ownerSessionId: hostSessionId,
				path: "/repo/src/app.py",
				line: 19,
				endLine: undefined,
			},
			{ stack: true },
		);

		delegateProps.openFile?.("../README.md", { line: 8 });
		expect(mocks.open).toHaveBeenLastCalledWith(
			hostSessionId,
			{
				kind: "file",
				address: "dsh-resource://file/session/session-host//repo/README.md",
				ownerSessionId: hostSessionId,
				path: "/repo/README.md",
				line: 8,
				endLine: undefined,
			},
			{ stack: true },
		);
	});

	it("marks and clears linked line ranges cleanly without redundant DOM writes", () => {
		const makeRow = () => {
			const classes = new Set<string>();
			const add = vi.fn((cls: string) => classes.add(cls));
			const remove = vi.fn((cls: string) => classes.delete(cls));
			return {
				classList: {
					contains: (cls: string) => classes.has(cls),
					add,
					remove,
				},
			};
		};
		const rows = [makeRow(), makeRow(), makeRow(), makeRow(), makeRow()];
		const container = {
			querySelectorAll: () => rows as unknown as ArrayLike<Element>,
		};

		const first = syncLinkedLineHighlight(container, 2, 4);
		expect(first).toBe(rows[1]);
		expect(
			rows.map((r) => r.classList.contains("dsh-tabs-linked-line")),
		).toEqual([false, true, true, true, false]);

		// Re-syncing identical range is idempotent (no redundant add/remove calls)
		const addCallsBefore = rows[1].classList.add.mock.calls.length;
		syncLinkedLineHighlight(container, 2, 4);
		expect(rows[1].classList.add.mock.calls.length).toBe(addCallsBefore);

		// Clearing removes highlight cleanly
		expect(syncLinkedLineHighlight(container, undefined)).toBeUndefined();
		expect(
			rows.map((r) => r.classList.contains("dsh-tabs-linked-line")),
		).toEqual([false, false, false, false, false]);
	});

	it("clamps auto-paging to targetLine + 200 for large linked line ranges", async () => {
		mocks.overlayState.set(hostSessionId, {
			kind: "file",
			path: "src/large.ts",
			ownerSessionId: hostSessionId,
			address: "dsh-resource://file/session/session-host/src/large.ts",
			title: "large.ts",
			line: 10,
			endLine: 500,
		});

		const readFile = vi.fn(
			async (_sid: SessionId, _path: string, offset: number) => ({
				ok: true as const,
				value: {
					text: `chunk-${offset}`,
					lines: 100,
					offset,
					eof: false,
				},
			}),
		);

		const renderOnce = () => {
			stateIndex = 0;
			effectCallbacks.length = 0;
			TabOverlayContent({
				sessionId: hostSessionId,
				hostSessionId,
				useSession: vi.fn((sel) => sel({ blank: false, openState: "open" })),
				useConversation: vi.fn((sel) => sel({ activeTargets: new Set() })),
				useSessions: vi.fn((sel) => sel({ byId: {} })),
				renderFactorySlot: vi.fn(),
				readFile: readFile as never,
				readBytes: vi.fn() as never,
				openInSidebar: vi.fn(),
			} as never);
		};

		// Initial render + load effect (offset 1, nextOffset = 101)
		renderOnce();
		effectCallback?.();
		await new Promise((r) => setTimeout(r, 10));

		// Next render: highlight/autoload effect triggers offset 101 (nextOffset 101 <= 210)
		renderOnce();
		for (const fn of effectCallbacks.slice(0, -1)) fn();
		await new Promise((r) => setTimeout(r, 10));

		// Next render: highlight/autoload effect triggers offset 201 (nextOffset 201 <= 210)
		renderOnce();
		for (const fn of effectCallbacks.slice(0, -1)) fn();
		await new Promise((r) => setTimeout(r, 10));

		// Next render: nextOffset = 301 > 210, so auto-paging stops cleanly
		renderOnce();
		for (const fn of effectCallbacks.slice(0, -1)) fn();
		await new Promise((r) => setTimeout(r, 10));

		expect(readFile.mock.calls.map((c) => c[2])).toEqual([1, 101, 201]);
	});
});
