import {
	IconCloseOutlineRegular,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";

/** The close control of an opened session, shown where its status dot would be. */
export function CloseSessionButton({
	title,
	onClose,
}: {
	readonly title: string;
	readonly onClose: () => void;
}) {
	return (
		<Tooltip label="Close" portal>
			<button
				type="button"
				className="dsh-inflight-card-slot-close"
				aria-label={`Close ${title}`}
				onClick={(event) => {
					event.stopPropagation();
					onClose();
				}}
			>
				<IconCloseOutlineRegular size={12} />
			</button>
		</Tooltip>
	);
}
