import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type { CommandRowProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import {
	Button,
	DisclosureRow,
	IconApiOutlineRegular,
	IconCheckOutlineRegular,
	IconCopyOutlineRegular,
	TextShimmer,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import copy from "copy-to-clipboard";
import { type ReactNode, useEffect, useState } from "react";
import { transcriptRemote } from "../transcript-remote.ts";

export const inject = ["remote", "slots", "uiSession"] as const;

type ReadTranscript = TypertRemoteNamespaceMap["debugTranscript"]["read"];

const COMMAND_ICON = <IconApiOutlineRegular size={14} />;
const NOOP = () => {};

const DEBUG_COMMAND_CSS = `
.dsh-debug-command {
	display: flex;
	flex-direction: column;
	width: 100%;
	min-width: 0;
}

.dsh-debug-leading {
	flex-shrink: 0;
}

.dsh-debug-title {
	font-weight: 400;
}

.dsh-debug-separator {
	flex: none;
	width: 2px;
	height: 2px;
	margin: 0 8px;
	border-radius: 1px;
	background: var(--dsw-alias-label-caption);
}

.dsh-debug-summary {
	min-width: 0;
	overflow: hidden;
	flex: 1 1 auto;
	font-size: var(--dsh-content-font-size-secondary, 13px);
	line-height: calc(24px + var(--dsh-content-font-delta, 0px));
	text-overflow: ellipsis;
	white-space: nowrap;
}

.dsh-debug-summary[data-error="true"] {
	color: var(--dsw-alias-state-error-primary);
}

.dsh-debug-accessory {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	flex: 0 1 auto;
	min-width: 0;
	flex-wrap: wrap;
}

.dsh-debug-command .dsh-debug-action {
	height: calc(24px + var(--dsh-content-font-delta, 0px));
	padding: 0 8px;
	font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
	line-height: 1;
	color: var(--dsw-alias-label-secondary);
	white-space: nowrap;
	transition: background-color 100ms ease, color 100ms ease;
}

.dsh-debug-command .dsh-debug-action:hover:not(:disabled) {
	color: var(--dsw-alias-label-primary);
}

.dsh-debug-command .dsh-debug-action:focus-visible {
	outline: 1.5px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
	outline-offset: 2px;
}

.dsh-debug-command .dsh-debug-action[data-copied="true"] svg {
	color: var(--dsw-alias-state-success-primary);
}

.dsh-debug-status {
	font-size: var(--dsh-content-font-size-secondary, 13px);
	line-height: calc(24px + var(--dsh-content-font-delta, 0px));
	color: var(--dsw-alias-label-tertiary);
}

.dsh-debug-status:empty {
	display: none;
}

.dsh-debug-status[data-copied="true"] {
	color: var(--dsw-alias-label-secondary);
}

.dsh-debug-status[data-error="true"] {
	color: var(--dsw-alias-state-error-primary);
}

@media (prefers-reduced-motion: reduce) {
	.dsh-debug-command .dsh-debug-action {
		transition: none;
	}
}
`;

function CommandRow({
	name,
	summary,
	running = false,
	error = false,
	statusRole = false,
	accessory,
}: {
	name: string;
	summary?: string;
	running?: boolean;
	error?: boolean;
	statusRole?: boolean;
	accessory?: ReactNode;
}) {
	return (
		<div
			className="dsh-debug-command"
			data-state={running ? "running" : error ? "error" : "ok"}
		>
			<style href="dsh-debug" precedence="default">
				{DEBUG_COMMAND_CSS}
			</style>
			<DisclosureRow
				leadingClassName="dsh-debug-leading"
				titleClassName="dsh-debug-title"
				icon={COMMAND_ICON}
				title={name}
				running={running}
				open={false}
				expandable={false}
				onToggle={NOOP}
				collapsedContent={
					summary === undefined ? undefined : (
						<>
							<span
								className="dsh-debug-separator"
								data-shimmer-decoration
								aria-hidden
							/>
							<span
								className="dsh-debug-summary"
								data-error={error ? "true" : undefined}
								role={statusRole ? "status" : undefined}
							>
								<TextShimmer>{summary}</TextShimmer>
							</span>
						</>
					)
				}
				headerAccessory={accessory}
			/>
		</div>
	);
}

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
		<span className="dsh-debug-accessory">
			<Button
				variant="outline"
				size="sm"
				className="dsh-debug-action"
				data-copied={status === "copied" ? "true" : undefined}
				disabled={status === "copying"}
				icon={
					status === "copied" ? (
						<IconCheckOutlineRegular size={13} />
					) : (
						<IconCopyOutlineRegular size={13} />
					)
				}
				onClick={copyText}
			>
				{label}
			</Button>
			<span
				role="status"
				className="dsh-debug-status"
				data-copied={status === "copied" ? "true" : undefined}
				data-error={status === "failed" ? "true" : undefined}
			>
				{status === "copied" && "Copied to clipboard"}
				{status === "failed" && "Clipboard copy failed. Try again."}
			</span>
		</span>
	);
}

type Preparation =
	| { kind: "idle" | "loading" | "empty" | "failed" }
	| { kind: "ready"; text: string };

function TranscriptCopy({
	name,
	read,
	sessionId,
	prepareImmediately,
	accessSignal,
}: {
	name: string;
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
			<CommandRow
				name={name}
				accessory={
					<CopyButton
						text={preparation.text}
						label="Copy transcript"
						accessSignal={accessSignal}
					/>
				}
			/>
		);
	}
	if (preparation.kind === "loading") {
		return (
			<CommandRow
				name={name}
				summary="Preparing transcript…"
				running
				statusRole
			/>
		);
	}
	if (preparation.kind === "empty") {
		return (
			<CommandRow
				name={name}
				summary="Session contains no events to copy"
				statusRole
			/>
		);
	}

	const failed = preparation.kind === "failed";
	return (
		<CommandRow
			name={name}
			summary={failed ? "Could not prepare transcript." : undefined}
			error={failed}
			statusRole={failed}
			accessory={
				<span className="dsh-debug-accessory">
					<Button
						variant="outline"
						size="sm"
						className="dsh-debug-action"
						onClick={() => {
							setPreparation({ kind: "loading" });
							setAttempt((count) => count + 1);
						}}
					>
						Prepare transcript
					</Button>
				</span>
			}
		/>
	);
}

function TranscriptCard({
	name,
	read,
	sessionId,
	prepareImmediately,
	uiSession,
}: {
	name: string;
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
		return (
			<CommandRow
				name={name}
				summary="Transcript access unavailable"
				statusRole
			/>
		);
	}
	return (
		<TranscriptCopy
			key={grant.sequence}
			name={name}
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
	const name = node.name ?? "command";

	if (node.outcome === null) {
		return <CommandRow name={name} summary="Running…" running statusRole />;
	}
	if (node.outcome.kind === "error" || node.outcome.text !== sessionId) {
		return (
			<CommandRow
				name={name}
				summary={
					node.outcome.kind === "error"
						? node.outcome.text
						: "Copy is unavailable for this command result"
				}
				error
				statusRole
			/>
		);
	}
	if (node.name === "copy-session-id") {
		return (
			<CommandRow
				name={name}
				accessory={
					<CopyButton
						key={sessionId}
						text={sessionId}
						label="Copy session ID"
					/>
				}
			/>
		);
	}
	return (
		<TranscriptCard
			key={sessionId}
			name={name}
			read={read}
			sessionId={sessionId}
			prepareImmediately={latest}
			uiSession={uiSession}
		/>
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
