import { describe, expect, it } from "vitest";
import { peerAddress } from "./peer-address.ts";

describe("peerAddress", () => {
	it("reads the remote address off the observed node socket shape", () => {
		const socket = {
			destroyed: false,
			remoteAddress: "127.0.0.1",
			localAddress: "127.0.0.1",
		};
		expect(peerAddress(socket)).toBe("127.0.0.1");
	});

	it("treats a missing socket, field or string as no peer", () => {
		expect(peerAddress(undefined)).toBeUndefined();
		expect(peerAddress(null)).toBeUndefined();
		expect(peerAddress("127.0.0.1")).toBeUndefined();
		// The declared contract promises only `destroyed`; an absent address is the
		// degradation a caller must read as "not loopback".
		expect(peerAddress({ destroyed: false })).toBeUndefined();
		expect(
			peerAddress({ destroyed: false, remoteAddress: 127 }),
		).toBeUndefined();
	});

	it("does not accept a renamed transport field", () => {
		expect(
			peerAddress({ destroyed: false, peerAddress: "127.0.0.1" }),
		).toBeUndefined();
	});
});
