/**
 * PURPOSE: Wire format of workflow run events (facts, not snapshots or deltas).
 * ALLOWED: zod, sibling files of state/.
 * FORBIDDEN: Imports from the legacy runner/effects/fold/types files; I/O.
 */

import { z } from "zod";

const envelope = {
	runId: z.string().min(1),
	owner: z.string().min(1),
};

export const resumeAtSchema = z.number().int().nonnegative();

export const pauseReasonSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("gate"), resumeAt: resumeAtSchema }),
	z.object({ kind: z.literal("interrupted"), resumeAt: resumeAtSchema }),
	z.object({
		kind: z.literal("failed"),
		resumeAt: resumeAtSchema,
		error: z.string(),
	}),
]);

export const runEventSchema = z.discriminatedUnion("type", [
	z.object({
		...envelope,
		type: z.literal("init"),
		stepCount: z.number().int().positive(),
	}),
	z.object({
		...envelope,
		type: z.literal("step-completed"),
		step: z.number().int().nonnegative(),
	}),
	z.object({
		...envelope,
		type: z.literal("output"),
		name: z.string().min(1),
		value: z.string(),
	}),
	z.object({
		...envelope,
		type: z.literal("wave-item-done"),
		item: z.string(),
		value: z.string(),
	}),
	z.object({
		...envelope,
		type: z.literal("wave-item-failed"),
		item: z.string(),
		error: z.string(),
	}),
	z.object({
		...envelope,
		type: z.literal("paused"),
		reason: pauseReasonSchema,
	}),
	z.object({
		...envelope,
		type: z.literal("resumed"),
		hint: z.string().optional(),
	}),
	z.object({ ...envelope, type: z.literal("aborted") }),
]);

export type RunEvent = z.infer<typeof runEventSchema>;
export type PauseReason = z.infer<typeof pauseReasonSchema>;
