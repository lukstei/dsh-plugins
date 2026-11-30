import {
	createTypertRemoteInfo,
	type RemoteResult,
} from "@deepseek-ai/dsh-typert-protocol";
import { z } from "zod";

const sessionIdCodec = {
	mode: "strict",
	typeSymbol: "dsh-debug#sessionId",
	create: () => z.string().min(1),
} as const;

export const transcriptRemote = createTypertRemoteInfo(
	{
		package: "dsh-debug",
		methods: {
			"debugTranscript/read": {
				service: "debugTranscript",
				invocation: { kind: "direct" },
				parameters: [
					{
						name: "id",
						source: "json",
						codec: sessionIdCodec,
						strictCodec: sessionIdCodec,
					},
				],
				cancellation: { parameter: "signal" },
				result: {
					mode: "strict",
					typeSymbol: "dsh-debug#transcript",
					create: () => z.string(),
				},
			},
		},
	},
	z,
);

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteMap {
		"debugTranscript/read": TypertRemoteNamespaceMap["debugTranscript"]["read"];
	}

	interface TypertRemoteNamespaceMap {
		debugTranscript: {
			read(id: string, signal: AbortSignal): Promise<RemoteResult<string>>;
		};
	}
}
