/** Ambient runtime type augmentations for DSH Split View. */
import type {} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { WorkspaceFileParams } from "@deepseek-ai/dsh-api-workspace-files/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
import type {} from "@deepseek-ai/dsh-client-ui-workspace/client";
import type {} from "./contract.ts";

declare module "@deepseek-ai/dsh-client-ui-sidebar-right/client" {
	interface SidebarRightResourceParamsMap {
		file: WorkspaceFileParams;
	}
}

export type {
	IWorkspaces,
	WorkspaceId,
	WorkspaceSnapshot,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
