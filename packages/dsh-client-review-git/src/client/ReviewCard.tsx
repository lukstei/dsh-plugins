import {
	IconBranchOutlineRegular,
	IconCheckOutlineRegular,
	IconCopyOutlineRegular,
	useClipboardCopy,
} from "@deepseek-ai/dsh-client-ui-primitives";
import css, { cssText } from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import { shortSha } from "@lukstei/dsh-util/review";
import type { ReviewLocation } from "@lukstei/dsh-util/types";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

/** One presented Git review: its commit message, its identifier line, and the open action. */
export interface ReviewCardProps {
	/** Commit message. */
	title: string;
	/** Full commit SHA, shown short and copied in full; omitted when the title already is the commit id. */
	commitSha?: string;
	/** Branch label or repository name the commit is shown against. */
	location: ReviewLocation;
	onOpen?: () => void;
}

/**
 * Render a short SHA or branch label as a copy button with copied feedback.
 * The card opens on Enter/Space, so the chip stops those keys from reaching it and lets the button's
 * native activation dispatch the click that copies.
 * @param props - chip kind, shown text, copied value, copied state, and copy action.
 * @returns the chip button.
 */
function DescriptionCopyChip({
	kind,
	text,
	value,
	copied,
	onCopy,
}: {
	kind: "commit-hash" | "branch";
	text: string;
	value: string;
	copied: boolean;
	onCopy: () => void;
}): ReactNode {
	const label = kind === "commit-hash" ? "commit hash" : "branch name";
	const iconSize = kind === "commit-hash" ? 11 : 12;
	const handleClick = (e: MouseEvent) => {
		e.stopPropagation();
		onCopy();
	};
	const handleKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Enter" || e.key === " ") e.stopPropagation();
	};
	const glyph = (
		<span className={css.reviewCopyIcon} aria-hidden>
			{copied ? (
				<IconCheckOutlineRegular size={iconSize} />
			) : (
				<IconCopyOutlineRegular size={iconSize} />
			)}
		</span>
	);

	return (
		<button
			type="button"
			className={
				kind === "commit-hash"
					? `${css.reviewDescriptionCopy} ${css.reviewDescriptionHash}`
					: css.reviewDescriptionCopy
			}
			data-commit-sha-copy={kind === "commit-hash" ? true : undefined}
			data-branch-name-copy={kind === "branch" ? true : undefined}
			data-copied={copied ? "true" : undefined}
			title={copied ? `Copied ${label}` : `Copy ${label}: ${value}`}
			aria-label={copied ? `Copied ${label}` : `Copy ${label}: ${value}`}
			onClick={handleClick}
			onKeyDown={handleKeyDown}
		>
			<span className={css.reviewDescriptionText}>{text}</span>
			{/* The hash has text on both sides, so its glyph shares the separator's cell instead of
			 * reserving a slot of its own; the dot crossfades into the glyph and the row never moves. */}
			{kind === "commit-hash" ? (
				<span className={css.reviewDescriptionSlot} aria-hidden>
					<span className={css.reviewDescriptionDot}>·</span>
					{glyph}
				</span>
			) : (
				glyph
			)}
		</button>
	);
}

/**
 * Render one review card in the transcript's turn tail.
 * @param props - commit message, commit SHA, location, and optional open action.
 * @returns the card row.
 */
export function ReviewCard({
	title,
	commitSha,
	location,
	onOpen,
}: ReviewCardProps): ReactNode {
	const branchName = location.kind === "branch" ? location.name : "";
	const messageCopy = useClipboardCopy(title);
	const hashCopy = useClipboardCopy(commitSha === undefined ? "" : commitSha);
	const branchCopy = useClipboardCopy(branchName);

	const handleCardClick = () => {
		if (onOpen !== undefined) {
			onOpen();
		}
	};

	const handleCardKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		if (onOpen !== undefined && (e.key === "Enter" || e.key === " ")) {
			e.preventDefault();
			onOpen();
		}
	};

	const handleMessageCopyClick = (e: MouseEvent) => {
		e.stopPropagation();
		const selection = window.getSelection()?.toString();
		if (selection && selection.length > 0) {
			return;
		}
		messageCopy.onCopy();
	};

	const handleMessageCopyKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			e.stopPropagation();
			messageCopy.onCopy();
		}
	};

	return (
		<div
			className={css.reviewCard}
			data-review-card
			data-clickable={onOpen !== undefined ? "true" : undefined}
			onClick={onOpen !== undefined ? handleCardClick : undefined}
			onKeyDown={onOpen !== undefined ? handleCardKeyDown : undefined}
			tabIndex={onOpen !== undefined ? 0 : undefined}
			role={onOpen !== undefined ? "button" : undefined}
		>
			<style>{cssText}</style>
			<span className={css.reviewIcon} aria-hidden>
				<IconBranchOutlineRegular size={20} />
			</span>
			<div className={css.reviewDetails}>
				<div className={css.reviewTitle}>
					{/* biome-ignore lint/a11y/useSemanticElements: Clickable text preserves text selection of the commit message */}
					<span
						className={css.reviewMessageCopy}
						data-commit-message-copy
						data-copied={messageCopy.copied ? "true" : undefined}
						title={
							messageCopy.copied
								? "Copied commit message"
								: `Click to copy commit message: ${title}`
						}
						onClick={handleMessageCopyClick}
						onKeyDown={handleMessageCopyKeyDown}
						tabIndex={0}
						role="button"
						aria-label={
							messageCopy.copied
								? "Copied commit message"
								: `Copy commit message: ${title}`
						}
					>
						<span className={css.reviewMessageText}>{title}</span>
						<span className={css.reviewCopyIcon} aria-hidden>
							{messageCopy.copied ? (
								<IconCheckOutlineRegular size={13} />
							) : (
								<IconCopyOutlineRegular size={13} />
							)}
						</span>
					</span>
				</div>
				<span className={css.reviewDescriptionRow}>
					{commitSha !== undefined && (
						<DescriptionCopyChip
							kind="commit-hash"
							text={shortSha(commitSha)}
							value={commitSha}
							copied={hashCopy.copied}
							onCopy={hashCopy.onCopy}
						/>
					)}
					{location.kind === "branch" ? (
						<DescriptionCopyChip
							kind="branch"
							text={location.name}
							value={location.name}
							copied={branchCopy.copied}
							onCopy={branchCopy.onCopy}
						/>
					) : (
						<span className={css.reviewDescriptionText} title={location.name}>
							{location.name}
						</span>
					)}
				</span>
			</div>
		</div>
	);
}
