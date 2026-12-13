/**
 * @dsh-hack H-B3-6-session-id-schema
 * @kind capability-gap
 * @env shared
 * @layer core
 * @detect typecheck
 * @gap upstream exports the branded `SessionId` type but no runtime schema for it
 * @breaks if `SessionId` stops being a branded string, the cast no longer typechecks
 * @removal-trigger upstream exports an official runtime schema (e.g. `sessionIdSchema`)
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { z } from "zod";

/** A non-empty string parsed into the branded `SessionId`. */
export const sessionIdSchema = z
	.string()
	.min(1)
	.transform((id) => id as SessionId);
