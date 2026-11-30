import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type { CommandRowProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import copy from "copy-to-clipboard";
import { useEffect, useState } from "react";
import { transcriptRemote } from "../transcript-remote.ts";

export const inject = ["remote", "slots", "uiSession"] as const;

type ReadTranscript = TypertRemoteNamespaceMap["debugTranscript"]["read"];

function CopyButton({
	text,
	label,
	accessSignal,
}: {
	text: string;
	label: string;
	accessSignal?: AbortSignal;
}) {
	const [status, setStatus] = useState<
		"idle" | "copying" | "copied" | "failed"
	>("idle");

	async function copyText() {
		if (accessSignal?.aborted) return;
		setStatus("copying");
		try {
			setStatus(
				(await copy(text, { format: "text/plain" })) ? "copied" : "failed",
			);
		} catch {
			setStatus("failed");
		}
	}

	return (
		<>
			<button type="button" disabled={status === "copying"} onClick={copyText}>
				{label}
			</button>{" "}
			<span role="status">
				{status === "copied" && "Copied to clipboard"}
				{status === "failed" && "Clipboard copy failed. Try again."}
			</span>
		</>
	);
}

type Preparation =
	| { kind: "idle" | "loading" | "empty" | "failed" }
	| { kind: "ready"; text: string };

function TranscriptCopy({
	read,
	sessionId,
	prepareImmediately,
	accessSignal,
}: {
	read: ReadTranscript;
	sessionId: string;
	prepareImmediately: boolean;
	accessSignal: AbortSignal;
}) {
	const [attempt, setAttempt] = useState(prepareImmediately ? 1 : 0);
	const [preparation, setPreparation] = useState<Preparation>(
		prepareImmediately ? { kind: "loading" } : { kind: "idle" },
	);

	useEffect(() => {
		if (attempt === 0) return;
		const controller = new AbortController();
		const signal = AbortSignal.any([controller.signal, accessSignal]);
		if (signal.aborted) return;
		void read(sessionId, signal)
			.then((result) => {
				if (signal.aborted) return;
				if (!result.ok) setPreparation({ kind: "failed" });
				else if (result.value === "") setPreparation({ kind: "empty" });
				else setPreparation({ kind: "ready", text: result.value });
			})
			.catch(() => {
				if (!signal.aborted) setPreparation({ kind: "failed" });
			});
		return () => controller.abort();
	}, [accessSignal, attempt, read, sessionId]);

	if (preparation.kind === "ready") {
		return (
			<CopyButton
				text={preparation.text}
				label="Copy transcript"
				accessSignal={accessSignal}
			/>
		);
	}
	if (preparation.kind === "loading")
		return <span role="status">Preparing transcript…</span>;
	if (preparation.kind === "empty")
		return <span role="status">Session contains no events to copy</span>;

	return (
		<>
			{preparation.kind === "failed" && (
				<span role="status">Could not prepare transcript. </span>
			)}
			<button
				type="button"
				onClick={() => {
					setPreparation({ kind: "loading" });
					setAttempt((count) => count + 1);
				}}
			>
				Prepare transcript
			</button>
		</>
	);
}

function TranscriptCard({
	read,
	sessionId,
	prepareImmediately,
	uiSession,
}: {
	read: ReadTranscript;
	sessionId: CommandRowProps["sessionId"];
	prepareImmediately: boolean;
	uiSession: Context["uiSession"];
}) {
	const [grant, setGrant] = useState<{
		sequence: number;
		signal: AbortSignal;
	}>();

	useEffect(() => {
		let sequence = 0;
		return uiSession.whenAccess(sessionId, "debugTranscript/read", () => {
			const controller = new AbortController();
			setGrant({ sequence: ++sequence, signal: controller.signal });
			return () => {
				controller.abort();
				setGrant(undefined);
			};
		});
	}, [sessionId, uiSession]);

	if (grant === undefined) {
		return <span role="status">Transcript access unavailable</span>;
	}
	return (
		<TranscriptCopy
			key={grant.sequence}
			read={read}
			sessionId={sessionId}
			prepareImmediately={prepareImmediately}
			accessSignal={grant.signal}
		/>
	);
}

function CommandCard({
	node,
	sessionId,
	useChat,
	read,
	uiSession,
}: CommandRowProps & {
	read: ReadTranscript;
	uiSession: Context["uiSession"];
}) {
	const latest = useChat((chat) => chat.legacy.nodes.at(-1)?.seq === node.seq);

	return (
		<div>
			<span>/{node.name} </span>
			{node.outcome === null ? (
				<span role="status">Running…</span>
			) : node.outcome.kind === "error" || node.outcome.text !== sessionId ? (
				<span role="status">
					{node.outcome.kind === "error"
						? node.outcome.text
						: "Copy is unavailable for this command result"}
				</span>
			) : node.name === "copy-session-id" ? (
				<CopyButton key={sessionId} text={sessionId} label="Copy session ID" />
			) : (
				<TranscriptCard
					key={sessionId}
					read={read}
					sessionId={sessionId}
					prepareImmediately={latest}
					uiSession={uiSession}
				/>
			)}
		</div>
	);
}

export async function apply(ctx: Context): Promise<void> {
	await ctx.remote.$mount(transcriptRemote);
	ctx.plugin({
		inject: ["remote.debugTranscript"],
		apply(remoteCtx) {
			const read = remoteCtx.remote.debugTranscript.read.bind(
				remoteCtx.remote.debugTranscript,
			);
			remoteCtx.effect(
				() =>
					remoteCtx.slots.inject("conversation.chat.commandview", () => {
						const render = (props: CommandRowProps) => (
							<CommandCard
								{...props}
								read={read}
								uiSession={remoteCtx.uiSession}
							/>
						);
						const disposeTranscript = remoteCtx.slots.register(
							{ name: "conversation.chat.commandview", key: "copy-transcript" },
							render,
						);
						const disposeId = remoteCtx.slots.register(
							{ name: "conversation.chat.commandview", key: "copy-session-id" },
							render,
						);
						return () => {
							disposeId();
							disposeTranscript();
						};
					}),
				"debug: clipboard command cards",
			);
		},
	});
}
