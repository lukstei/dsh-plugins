import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import {
	buildFileOverlay,
	extensionOf,
	imageMimeTypeOf,
	normalizeLineRange,
	parseFileUri,
	previewKindOf,
} from "../src/client/file-preview.ts";

describe("file preview classification", () => {
	it("reads the extension from POSIX and Windows paths", () => {
		expect(extensionOf("docs/README.md")).toBe("md");
		expect(extensionOf("C:\\notes\\Plan.Markdown")).toBe("markdown");
		expect(extensionOf("archive.tar.gz")).toBe("gz");
	});

	it("has no extension for dotfiles and bare names", () => {
		expect(extensionOf(".gitignore")).toBe("");
		expect(extensionOf("Makefile")).toBe("");
		expect(extensionOf("src/client/")).toBe("");
	});

	it("maps displayable image extensions to MIME types", () => {
		expect(imageMimeTypeOf("assets/logo.png")).toBe("image/png");
		expect(imageMimeTypeOf("assets/photo.JPEG")).toBe("image/jpeg");
		expect(imageMimeTypeOf("assets/icon.svg")).toBe("image/svg+xml");
		expect(imageMimeTypeOf("assets/readme.md")).toBeUndefined();
	});

	it("classifies Markdown, images, and everything else", () => {
		expect(previewKindOf("docs/guide.md")).toBe("markdown");
		expect(previewKindOf("docs/guide.markdown")).toBe("markdown");
		expect(previewKindOf("docs/guide.mdx")).toBe("markdown");
		expect(previewKindOf("assets/screenshot.webp")).toBe("image");
		expect(previewKindOf("src/index.ts")).toBe("text");
		expect(previewKindOf("Makefile")).toBe("text");
	});
});

describe("parseFileUri", () => {
	it("parses POSIX file URIs with #L line ranges and colon suffixes", () => {
		expect(
			parseFileUri("file:///Users/dev/project/src/index.tsx#L147-L153"),
		).toEqual({
			path: "/Users/dev/project/src/index.tsx",
			line: 147,
			endLine: 153,
		});
		expect(parseFileUri("file:///Users/dev/My%20File.md#L12")).toEqual({
			path: "/Users/dev/My File.md",
			line: 12,
		});
		expect(parseFileUri("file:///Users/dev/app.ts:42:3")).toEqual({
			path: "/Users/dev/app.ts",
			line: 42,
		});
		expect(parseFileUri("file:///Users/dev/app.ts:42-48")).toEqual({
			path: "/Users/dev/app.ts",
			line: 42,
			endLine: 48,
		});
		expect(parseFileUri("file://localhost/Users/dev/README.md")).toEqual({
			path: "/Users/dev/README.md",
		});
	});

	it("normalizes Windows drive and UNC file URIs", () => {
		expect(parseFileUri("file:///C:/repo/src/app.ts#L9")).toEqual({
			path: "C:/repo/src/app.ts",
			line: 9,
		});
		expect(parseFileUri("file://server/share/docs/plan.md")).toEqual({
			path: "//server/share/docs/plan.md",
		});
	});

	it("ignores invalid line ranges and rejects non-file or queried URIs", () => {
		expect(parseFileUri("file:///Users/dev/app.ts#L10-L3")).toEqual({
			path: "/Users/dev/app.ts",
		});
		expect(parseFileUri("file:///Users/dev/app.ts?raw=1")).toBeUndefined();
		expect(parseFileUri("file:///")).toBeUndefined();
		expect(parseFileUri("https://example.com/a.ts")).toBeUndefined();
		expect(parseFileUri("dsh://sessions/s1")).toBeUndefined();
	});

	it("normalizes line ranges and builds file overlay descriptors", () => {
		expect(normalizeLineRange(12, 18)).toEqual({ line: 12, endLine: 18 });
		expect(normalizeLineRange(12, 12)).toEqual({ line: 12 });
		expect(normalizeLineRange(12, 4)).toEqual({ line: 12 });
		expect(normalizeLineRange(0, 5)).toEqual({});
		expect(normalizeLineRange("12", 18)).toEqual({});

		const sessionId = "session-1" as SessionId;
		expect(
			buildFileOverlay({
				address: "dsh-resource://file/session/session-1/src/app.ts",
				ownerSessionId: sessionId,
				path: "src/app.ts",
				line: 10,
				endLine: 20,
			}),
		).toEqual({
			address: "dsh-resource://file/session/session-1/src/app.ts",
			ownerSessionId: sessionId,
			path: "src/app.ts",
			title: "app.ts",
			line: 10,
			endLine: 20,
		});
		expect(
			buildFileOverlay({
				address: "dsh-resource://file/session/session-1//repo/app.ts",
				ownerSessionId: sessionId,
				path: "/repo/app.ts",
				line: 5,
				endLine: 2,
			}),
		).toEqual({
			address: "dsh-resource://file/session/session-1//repo/app.ts",
			ownerSessionId: sessionId,
			path: "/repo/app.ts",
			title: "app.ts",
			fullPath: "/repo/app.ts",
			line: 5,
		});
	});
});
