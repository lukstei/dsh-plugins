import type {
	FactoryLocalComponentPropsOf,
	PropsRenderFactories,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import { KanbanMatchJump } from "./KanbanMatchJump.tsx";

// edge case: the preview hides the composer seat holding the Hero Workspace picker; resolving without `adopt` declines any pick.
const declineWorkspacePick = async (): Promise<void> => {};

function FixedChatConversationView(
	props: FactoryLocalComponentPropsOf<"conversation.content", "views">,
) {
	return <>{props.renderSlot("conversation.session", { view: "chat" })}</>;
}

/**
 * Purpose: Occupant of `kanban.preview`: the embedded read-only conversation of the scoped session.
 * Contract:
 * - Inputs: Session-scoped runtime hooks, the factory renderer, and the requested match jump with its history loader.
 * - Outputs: The Chat view of `conversation.content` in embedded mode (composer hidden via preview styles), scrolled to the requested match.
 * - Throws / Errors: Never throws.
 */
export function KanbanSessionPreview({
	sessionId,
	jump,
	history,
	useChat,
	useSession,
	useConversation,
	useSessions,
	renderFactorySlot,
}: PropsRuntime<"kanban.preview"> & PropsRenderFactories) {
	const session = useSession((value) => value);
	const conversation = useConversation((value) => value);
	const summaryBlank = useSessions((state) => state.byId[sessionId]?.blank);
	// smell: phase duplicated from session tabs because ui-conversation is not importable from a platform bundle
	const active =
		conversation.activeTargets.size > 0 ||
		(!session.blank && !session.awaitingFirstTurn) ||
		session.running;
	const blank = !active && !session.promptAttempted;
	const hero = blank && (session.openState === "open" || summaryBlank === true);
	const settling =
		blank && session.openState === "loading" && summaryBlank !== true;
	const content = renderFactorySlot(
		"conversation.content",
		{
			variant: "embedded",
			phase: settling ? "settling" : hero ? "hero" : "active",
			hero,
			onWorkspaceSelected: declineWorkspacePick,
		},
		{ slots: { views: FixedChatConversationView } },
	);
	return (
		<KanbanMatchJump
			jump={jump}
			history={history}
			useChat={useChat}
			open={session.openState === "open"}
		>
			{content}
		</KanbanMatchJump>
	);
}
