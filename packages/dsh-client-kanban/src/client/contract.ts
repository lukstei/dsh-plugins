/**
 * The Kanban board's client contract: the projection keys and the record shape another
 * plugin reads to place a session on the lane the board shows. Types only — registering
 * the projection, its schemas and the write commands stay with the Kanban plugin.
 */
import type {} from "@deepseek-ai/dsh-session-projection/types";

export type { KanbanLane, KanbanRecord } from "../types.ts";
