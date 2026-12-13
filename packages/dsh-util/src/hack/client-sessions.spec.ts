import { describe, expect, it } from "vitest";
import { clientSessionService } from "./client-sessions.ts";

interface DemoService {
	readonly list: { getSnapshot(): string };
	readonly using: (id: string) => Promise<void>;
}

function service(): DemoService {
	return {
		list: { getSnapshot: () => "rows" },
		using: async () => {},
	};
}

describe("clientSessionService", () => {
	it("returns the merged object when every named member exists", () => {
		const merged = service();
		const resolved = clientSessionService<DemoService>(merged, [
			"list",
			"using",
		]);
		expect(resolved).toBe(merged);
	});

	it("accepts a member reached through the prototype", () => {
		class Inherited {
			list = { getSnapshot: () => "rows" };
		}
		const merged = new Inherited();
		expect(clientSessionService<{ list: unknown }>(merged, ["list"]).list).toBe(
			merged.list,
		);
	});

	it("names the missing member when the private merge changes", () => {
		expect(() =>
			clientSessionService<DemoService>({ list: service().list }, [
				"list",
				"using",
			]),
		).toThrow(/lacks using/u);
	});

	it("fails explicitly when ctx.sessions is not an object", () => {
		expect(() => clientSessionService<DemoService>(undefined, [])).toThrow(
			/not an object/u,
		);
		expect(() => clientSessionService<DemoService>(null, [])).toThrow(
			/not an object/u,
		);
	});

	it("does not accept a member whose value is undefined", () => {
		expect(() =>
			clientSessionService<{ list: unknown }>({ list: undefined }, ["list"]),
		).toThrow(/lacks list/u);
	});
});
