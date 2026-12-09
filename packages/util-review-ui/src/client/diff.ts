export interface DiffHunkLine {
	type: " " | "-" | "+";
	line: string;
}

/** A final newline ends the last line; it does not start another one. */
function linesOf(content: string): string[] {
	return content.replace(/\n$/, "").split("\n");
}

/** Beyond this many edits the trace memory grows too large; the caller falls back to a block replace. */
const MAX_EDITS = 2000;

/**
 * Shortest edit script (Myers O(ND)): cost follows the number of edits, not the file size.
 * @returns the line ops, or null when more than MAX_EDITS edits are needed.
 */
function myersDiff(a: string[], b: string[]): DiffHunkLine[] | null {
	const n = a.length;
	const m = b.length;
	const max = Math.min(n + m, MAX_EDITS);
	const offset = max + 1;
	const v = new Int32Array(2 * max + 3);
	const trace: Int32Array[] = [];
	for (let d = 0; d <= max; d++) {
		trace.push(v.slice());
		for (let k = -d; k <= d; k += 2) {
			let x =
				k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
					? v[offset + k + 1]
					: v[offset + k - 1] + 1;
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) return backtrack(a, b, trace, offset);
		}
	}
	return null;
}

function backtrack(
	a: string[],
	b: string[],
	trace: Int32Array[],
	offset: number,
): DiffHunkLine[] {
	const ops: DiffHunkLine[] = [];
	let x = a.length;
	let y = b.length;
	for (let d = trace.length - 1; d >= 0; d--) {
		const v = trace[d];
		const k = x - y;
		const prevK =
			k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
				? k + 1
				: k - 1;
		const prevX = v[offset + prevK];
		const prevY = prevX - prevK;
		while (x > prevX && y > prevY) {
			ops.push({ type: " ", line: a[x - 1] });
			x--;
			y--;
		}
		if (d > 0) {
			if (x === prevX) ops.push({ type: "+", line: b[prevY] });
			else ops.push({ type: "-", line: a[prevX] });
		}
		x = prevX;
		y = prevY;
	}
	return ops.reverse();
}

export function createUnifiedDiff(
	path: string,
	before: string | null,
	after: string | null,
): string {
	if (before === null && after === null) return "";
	if (before === null) {
		const lines = linesOf(after ?? "");
		return [
			`--- /dev/null`,
			`+++ b/${path}`,
			`@@ -0,0 +1,${lines.length} @@`,
			...lines.map((l) => `+${l}`),
		].join("\n");
	}
	if (after === null) {
		const lines = linesOf(before ?? "");
		return [
			`--- a/${path}`,
			`+++ /dev/null`,
			`@@ -1,${lines.length} +0,0 @@`,
			...lines.map((l) => `-${l}`),
		].join("\n");
	}

	// edge case: a newline-only change must keep its empty row, or the diff would be empty
	const terminated = before.endsWith("\n") && after.endsWith("\n");
	const a = terminated ? linesOf(before) : before.split("\n");
	const b = terminated ? linesOf(after) : after.split("\n");

	if (before === after) return "";

	// Trim common prefix
	let prefix = 0;
	while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
		prefix++;
	}

	// Trim common suffix
	let aEnd = a.length - 1;
	let bEnd = b.length - 1;
	while (aEnd >= prefix && bEnd >= prefix && a[aEnd] === b[bEnd]) {
		aEnd--;
		bEnd--;
	}

	const aMid = a.slice(prefix, aEnd + 1);
	const bMid = b.slice(prefix, bEnd + 1);

	const midOps = myersDiff(aMid, bMid) ?? [
		// edge case: past the edit cap the file is effectively rewritten, so one block is accurate
		...aMid.map((l) => ({ type: "-" as const, line: l })),
		...bMid.map((l) => ({ type: "+" as const, line: l })),
	];
	const ops: DiffHunkLine[] = [
		...a.slice(0, prefix).map((l) => ({ type: " " as const, line: l })),
		...midOps,
		...a.slice(aEnd + 1).map((l) => ({ type: " " as const, line: l })),
	];

	const context = 3;
	// Find hunks (regions containing changes with up to 3 lines of context)
	const changeIndices: number[] = [];
	for (let idx = 0; idx < ops.length; idx++) {
		if (ops[idx].type !== " ") changeIndices.push(idx);
	}

	if (changeIndices.length === 0) return "";

	interface HunkRange {
		start: number;
		end: number;
	}

	const ranges: HunkRange[] = [];
	let currentRange: HunkRange = {
		start: Math.max(0, changeIndices[0] - context),
		end: Math.min(ops.length - 1, changeIndices[0] + context),
	};

	for (let k = 1; k < changeIndices.length; k++) {
		const nextChange = changeIndices[k];
		const nextStart = Math.max(0, nextChange - context);
		const nextEnd = Math.min(ops.length - 1, nextChange + context);

		if (nextStart <= currentRange.end + 1) {
			currentRange.end = nextEnd;
		} else {
			ranges.push(currentRange);
			currentRange = { start: nextStart, end: nextEnd };
		}
	}
	ranges.push(currentRange);

	const result: string[] = [`--- a/${path}`, `+++ b/${path}`];

	let oldLineNum = 1;
	let newLineNum = 1;
	let opIdx = 0;

	for (const range of ranges) {
		// Advance line numbers to range.start
		while (opIdx < range.start) {
			if (ops[opIdx].type === "-") oldLineNum++;
			else if (ops[opIdx].type === "+") newLineNum++;
			else {
				oldLineNum++;
				newLineNum++;
			}
			opIdx++;
		}

		const hunkOldStart = oldLineNum;
		const hunkNewStart = newLineNum;
		let hunkOldCount = 0;
		let hunkNewCount = 0;
		const hunkLines: string[] = [];

		while (opIdx <= range.end) {
			const op = ops[opIdx];
			hunkLines.push(`${op.type}${op.line}`);
			if (op.type === "-") {
				oldLineNum++;
				hunkOldCount++;
			} else if (op.type === "+") {
				newLineNum++;
				hunkNewCount++;
			} else {
				oldLineNum++;
				newLineNum++;
				hunkOldCount++;
				hunkNewCount++;
			}
			opIdx++;
		}

		result.push(
			`@@ -${hunkOldStart},${hunkOldCount} +${hunkNewStart},${hunkNewCount} @@`,
		);
		result.push(...hunkLines);
	}

	return result.join("\n");
}
