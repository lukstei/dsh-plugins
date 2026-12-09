import {
	IconBranchOutlineRegular,
	IconCheckOutlineRegular,
	IconCopyOutlineRegular,
	useClipboardCopy,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import css, { cssText } from "./GitDiffPane.module.css";

/** One presented Git review: its commit message, its identifier line, and the open action. */
export interface ReviewCardProps {
	/** Commit message. */
	title: string;
	/** Short SHA plus the branch (or repository) the commit belongs to. */
	description: string;
	/** Branch label shown in the description; omitted for a commit with no branch anchor. */
	branchName?: string;
	onOpen?: () => void;
}

/**
 * Render one review card in the transcript's turn tail.
 * @param props - commit message, identifier line, branch name, and optional open action.
 * @returns the card row.
 */
export function ReviewCard({
	title,
	description,
	branchName = "",
	onOpen,
}: ReviewCardProps): ReactNode {
	const messageCopy = useClipboardCopy(title);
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

	const handleBranchCopyClick = (e: MouseEvent) => {
		e.stopPropagation();
		branchCopy.onCopy();
	};

	const handleBranchCopyKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			e.stopPropagation();
			branchCopy.onCopy();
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
						{messageCopy.copied && (
							<span className={css.reviewCopyFeedback}>Copied!</span>
						)}
					</span>
				</div>
				<span className={css.reviewDescriptionRow}>
					<span className={css.reviewDescriptionText} title={description}>
						{description}
					</span>
					{branchName !== "" && (
						<button
							type="button"
							className={css.reviewDescriptionCopy}
							data-branch-name-copy
							data-copied={branchCopy.copied ? "true" : undefined}
							title={
								branchCopy.copied
									? "Copied branch name"
									: `Copy branch name: ${branchName}`
							}
							aria-label={
								branchCopy.copied
									? "Copied branch name"
									: `Copy branch name: ${branchName}`
							}
							onClick={handleBranchCopyClick}
							onKeyDown={handleBranchCopyKeyDown}
						>
							<span className={css.reviewCopyIcon} aria-hidden>
								{branchCopy.copied ? (
									<IconCheckOutlineRegular size={12} />
								) : (
									<IconCopyOutlineRegular size={12} />
								)}
							</span>
							{branchCopy.copied && (
								<span className={css.reviewCopyFeedback}>Copied!</span>
							)}
						</button>
					)}
				</span>
			</div>
		</div>
	);
}
