/**
 * Purpose: Toolbar entry that opens the shown session in the native view, where
 * the full Conversation header (Session panel, output, Stop) is available.
 * Contract:
 * - Inputs: none; the toolbar's session is the target.
 * - Outputs: The icon button and its tooltip.
 * - Throws / Errors: Never throws.
 */
import {
	Button,
	IconRightUpOutlineRegular,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import { sessionTabsStore } from "./session-tabs-store.ts";

export function SessionNativeViewAction() {
	return (
		<Tooltip label="Open this session in the native view" portal>
			<Button
				variant="ghost"
				size="sm"
				className="dsh-tabs-icon-btn dsh-pin"
				aria-label="Open this session in the native view"
				icon={<IconRightUpOutlineRegular size={14} />}
				onClick={() => sessionTabsStore.openNative()}
			/>
		</Tooltip>
	);
}
