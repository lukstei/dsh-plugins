/**
 * Quote-aware POSIX-shell tokenizing and quoting. It models one shell line the way the
 * approval and cache layers need to read it; it does not expand variables, globs or
 * command substitution.
 */

/** One token, with the source offset it started at and whether it carried quotes. */
export interface ShellToken {
	readonly value: string;
	readonly quoted: boolean;
	readonly start: number;
}

function isWhitespace(char: string): boolean {
	return /\s/.test(char);
}

/** Quote-aware split of one range. Quotes are removed; adjacent segments join. */
export function tokenizeRange(
	input: string,
	start: number,
	end: number,
): readonly ShellToken[] {
	const tokens: ShellToken[] = [];
	let index = start;
	while (index < end) {
		while (index < end && isWhitespace(input[index])) index += 1;
		if (index >= end) break;
		const tokenStart = index;
		let value = "";
		let quoted = false;
		while (index < end && !isWhitespace(input[index])) {
			const char = input[index];
			if (char === "'") {
				quoted = true;
				index += 1;
				while (index < end && input[index] !== "'") {
					value += input[index];
					index += 1;
				}
				if (index < end) index += 1;
			} else if (char === '"') {
				quoted = true;
				index += 1;
				while (index < end && input[index] !== '"') {
					if (
						input[index] === "\\" &&
						index + 1 < end &&
						(input[index + 1] === '"' || input[index + 1] === "\\")
					) {
						value += input[index + 1];
						index += 2;
					} else {
						value += input[index];
						index += 1;
					}
				}
				if (index < end) index += 1;
			} else if (char === "\\" && index + 1 < end) {
				value += input[index + 1];
				index += 2;
			} else {
				value += char;
				index += 1;
			}
		}
		tokens.push({ value, quoted, start: tokenStart });
	}
	return tokens;
}

/** Formats argv into one shell-escaped line; derives from {@link tokenizeRange}'s quoting rules. */
export function joinShellArgv(argv: readonly string[]): string {
	return argv
		.map((arg) => {
			if (
				arg.length > 0 &&
				!arg.startsWith("~") &&
				/^[a-zA-Z0-9_./:=+@,-]+$/.test(arg)
			) {
				return arg;
			}
			return `'${arg.replaceAll("'", "'\\''")}'`;
		})
		.join(" ");
}

/** Quotes a command string for passing to `-c '<script>'` in POSIX shell. */
export function quoteShellScript(cmd: string): string {
	return `'${cmd.replaceAll("'", "'\\''")}'`;
}

/**
 * Quote-aware whitespace split with leading `VAR=value` assignments stripped.
 * Quotes are removed from every token and a quoted assignment stays one token.
 * Also strips `rtk` / `rtk proxy` prefixes so approval and cache layers identify
 * the underlying command when wrapped by RTK.
 */
export function tokenizeCommand(commandLine: string): readonly string[] {
	let tokens = tokenizeRange(commandLine, 0, commandLine.length)
		.map((token) => token.value)
		.filter(Boolean);
	// Strip leading environment variable assignments like PAGER=cat
	while (
		tokens.length > 0 &&
		tokens[0].includes("=") &&
		!tokens[0].startsWith("-")
	) {
		tokens = tokens.slice(1);
	}
	// Strip rtk / rtk proxy wrapper prefix
	if (tokens.length > 0 && tokens[0] === "rtk") {
		tokens = tokens.slice(1);
		if (tokens.length > 0 && tokens[0] === "proxy") {
			tokens = tokens.slice(1);
		}
	}
	return tokens;
}
