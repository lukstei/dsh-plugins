import type { MenuEntry } from "@deepseek-ai/dsh-client-ui-primitives";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { isValidElement, type ReactNode } from "react";
import { describe, expect, test } from "vitest";
import { buildScratchMenu } from "../src/client/ScratchFilesMenu.tsx";
import type {
	ScratchFile,
	ScratchSessionGroup,
} from "../src/client/scratch-files.ts";

const current = SessionId("current");
const parent = SessionId("parent");

/** One scratch file of the given session, addressed by its path below the scratch directory. */
function file(sessionId: SessionId, displayPath: string): ScratchFile {
	const path = `/repo/.agents/scratch/${sessionId}/${displayPath}`;
	return {
		path,
		displayPath,
		name: displayPath.slice(displayPath.lastIndexOf("/") + 1),
	};
}

/** Whether one entry is a heading. */
const isLabel = (
	entry: MenuEntry,
): entry is Extract<MenuEntry, { type: "label" }> =>
	"type" in entry && entry.type === "label";

/** Row ids in menu order, skipping headings. */
const rowIds = (items: readonly MenuEntry[]): string[] =>
	items.flatMap((entry) => (isLabel(entry) ? [] : [entry.id]));

/** Visible text of one row label, which may be a nested span tree. */
const textOf = (node: ReactNode): string => {
	if (typeof node === "string") return node;
	if (typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(textOf).join("");
	if (isValidElement<{ children?: ReactNode }>(node))
		return textOf(node.props.children);
	return "";
};

describe("scratch files menu", () => {
	test("shows one loading row before the chain settles", () => {
		expect(buildScratchMenu({ status: "loading" })).toEqual({
			items: [
				{ id: "loading", label: "Loading scratch files…", disabled: true },
			],
			targets: new Map(),
		});
	});

	test("groups the shown session first and the handoff parents after it", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: current,
				depth: 0,
				status: "ready",
				truncated: false,
				files: [file(current, "plan.md"), file(current, "sub/notes.md")],
			},
			{
				sessionId: parent,
				depth: 1,
				status: "ready",
				truncated: false,
				files: [file(parent, "brief.md")],
			},
		];
		const { items, targets } = buildScratchMenu({ status: "ready", groups });
		expect(items.filter(isLabel).map((entry) => entry.text)).toEqual([
			"This session",
			"Parent",
		]);
		expect(rowIds(items)).toEqual([
			`${current}:${file(current, "plan.md").path}`,
			`${current}:${file(current, "sub/notes.md").path}`,
			`${parent}:${file(parent, "brief.md").path}`,
		]);
		expect(targets.get(`${parent}:${file(parent, "brief.md").path}`)).toEqual({
			ownerSessionId: parent,
			path: file(parent, "brief.md").path,
		});
	});

	test("labels a row with its path relative to the scratch directory", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: current,
				depth: 0,
				status: "ready",
				truncated: false,
				files: [file(current, "plan.md"), file(current, "sub/notes.md")],
			},
		];
		const rows = buildScratchMenu({ status: "ready", groups }).items.filter(
			(entry) => !isLabel(entry),
		);
		const labelOf = (suffix: string): string => {
			const row = rows.find((entry) => entry.id.endsWith(suffix));
			if (row === undefined || !("label" in row))
				throw new Error(`missing row: ${suffix}`);
			return textOf(row.label);
		};
		expect(labelOf("plan.md")).toBe("plan.md");
		expect(labelOf("sub/notes.md")).toBe("sub/notes.md");
	});

	test("numbers parents deeper than the immediate one", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: parent,
				depth: 2,
				status: "ready",
				truncated: false,
				files: [file(parent, "old.md")],
			},
		];
		const { items } = buildScratchMenu({ status: "ready", groups });
		expect(items.filter(isLabel).map((entry) => entry.text)).toEqual([
			"Parent (2)",
		]);
	});

	test("skips sessions without files and says so when nothing is left", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: current,
				depth: 0,
				status: "ready",
				truncated: false,
				files: [],
			},
			{
				sessionId: parent,
				depth: 1,
				status: "missing",
			},
		];
		expect(buildScratchMenu({ status: "ready", groups }).items).toEqual([
			{ id: "empty", label: "No scratch files yet", disabled: true },
		]);
	});

	test("keeps a failed session group visible with the failure reason", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: parent,
				depth: 1,
				status: "failed",
				message: "gateway/internal: carrier lost",
			},
		];
		const { items, targets } = buildScratchMenu({ status: "ready", groups });
		expect(items.filter(isLabel).map((entry) => entry.text)).toEqual([
			"Parent",
		]);
		expect(items.at(-1)).toMatchObject({
			id: `failed:${parent}`,
			disabled: true,
		});
		expect(targets.size).toBe(0);
	});

	test("marks a cut session listing", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: current,
				depth: 0,
				status: "ready",
				truncated: true,
				files: [file(current, "plan.md")],
			},
		];
		expect(
			buildScratchMenu({ status: "ready", groups }).items.at(-1),
		).toMatchObject({
			id: `more:${current}`,
			label: "More files not shown",
			disabled: true,
		});
	});

	test("keeps a cut session whose files all sit below the depth cap", () => {
		const groups: ScratchSessionGroup[] = [
			{
				sessionId: current,
				depth: 0,
				status: "ready",
				truncated: true,
				files: [],
			},
		];
		const { items, targets } = buildScratchMenu({ status: "ready", groups });
		expect(items.filter(isLabel).map((entry) => entry.text)).toEqual([
			"This session",
		]);
		expect(items.at(-1)).toMatchObject({
			id: `more:${current}`,
			label: "More files not shown",
			disabled: true,
		});
		expect(targets.size).toBe(0);
	});
});
