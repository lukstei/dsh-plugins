import { describe, expect, it } from "vitest";
import { formatAge, formatCompactAge } from "./time.ts";

const now = 1_000_000_000;
const ago = (ms: number) => formatAge(now - ms, now);
const compactAgo = (ms: number) => formatCompactAge(now - ms, now);

describe("formatAge", () => {
	it("reads anything under a minute as just now", () => {
		expect(ago(0)).toBe("just now");
		expect(ago(59_000)).toBe("just now");
		expect(ago(59_999)).toBe("just now");
	});

	it("names whole minutes below an hour", () => {
		expect(ago(60_000)).toBe("1m ago");
		expect(ago(120_000)).toBe("2m ago");
		expect(ago(119_000)).toBe("1m ago");
		expect(ago(3_500_000)).toBe("58m ago");
	});

	it("names whole hours below a day", () => {
		expect(ago(3_600_000)).toBe("1h ago");
		expect(ago(7_200_000)).toBe("2h ago");
		expect(ago(86_399_000)).toBe("23h ago");
	});

	it("names whole days beyond a day", () => {
		expect(ago(86_400_000)).toBe("1d ago");
		expect(ago(86_400_000 * 3)).toBe("3d ago");
	});

	it("never reports a negative age", () => {
		expect(formatAge(now + 5_000, now)).toBe("just now");
	});
});

describe("formatCompactAge", () => {
	it("uses one bucket per unit without the phrase", () => {
		expect(compactAgo(0)).toBe("now");
		expect(compactAgo(59_999)).toBe("now");
		expect(compactAgo(60_000)).toBe("1m");
		expect(compactAgo(3_500_000)).toBe("58m");
		expect(compactAgo(7_200_000)).toBe("2h");
		expect(compactAgo(86_400_000 * 3)).toBe("3d");
	});

	it("floors exactly like formatAge", () => {
		for (const ms of [
			0, 5_000, 59_999, 60_000, 119_000, 3_599_000, 3_600_000,
		]) {
			const long = formatAge(now - ms, now).replace(" ago", "");
			expect(compactAgo(ms)).toBe(long === "just now" ? "now" : long);
		}
	});

	it("never reports a negative age", () => {
		expect(formatCompactAge(now + 5_000, now)).toBe("now");
	});
});
