/**
 * PURPOSE: Type contracts for the in-memory workflow test runner's behavior hooks.
 * CONTRACT: Zero runtime dependencies except pure TypeScript interfaces.
 */

import type { SubagentErrorCode } from "@deepseek-ai/dsh-subagent";
import type { SubagentConfig, WorkflowEffect } from "../types.ts";

export interface PromptInterruptionBehavior {
	stepIndex?: number;
	abort?: boolean;
	pause?: boolean;
	error?: string;
	/** Ends the turn without an abort signal, modeling a user stop (D3). */
	stopped?: boolean;
}

export interface SubagentBehavior {
	outputs?: Record<string, string>;
	defaultOutput?: string;
	structured?: Record<string, unknown> | null;
	structuredOutputs?: Record<string, Record<string, unknown>>;
	throwAtStepIndex?: number;
	errorMessage?: string;
	abortAtStepIndex?: number;
	pauseAtStepIndex?: number;
	/** Whether the simulated provider accepts a reserved child id for a continuation. */
	continuationSupport?: "supported" | "unsupported";
	/**
	 * Failure of a continuation attempt (a dispatch carrying `resumeChildId`):
	 * `resumability` is a coded `SubagentError`, `other` a plain error.
	 */
	continuationFailure?:
		| {
				kind: "resumability";
				code: SubagentErrorCode;
				message?: string;
		  }
		| { kind: "other"; message: string };
	/** Provider-style failures keyed by dispatch ordinal, so a retry can succeed. */
	failures?: Record<
		string,
		{
			stopReason: "error" | "max-tokens" | "refusal";
			diagnostic?: string;
		}
	>;
}

export interface AgentBehavior {
	initiallyBusy?: boolean;
	resolveBusyAfterMs?: number;
	abortWhileBusy?: boolean;
	preExistingTitle?: string;
	whenIdleError?: string;
}

export interface OutputSimulation {
	stepIndex?: number;
	attempt?: number;
	file?: {
		path: string;
		content: string;
		base?: "scratch" | "workspace";
	};
	string?: {
		name: string;
		value: string;
	};
	list?: {
		name: string;
		value: string | string[];
	};
}

export interface WorkflowRunnerBehavior {
	promptInterruption?: PromptInterruptionBehavior;
	abortBeforeComplete?: boolean;
	subagent?: SubagentBehavior;
	agent?: AgentBehavior;
	initialEvents?: {
		type: string;
		data?: unknown;
	}[];
	missingSessionId?: boolean;
	outputs?: OutputSimulation[];
	subagentRouteValidation?: (
		config: SubagentConfig,
		signal?: AbortSignal,
	) => string | undefined;
}

export interface DispatchedSubagentInvocation {
	effect: Extract<WorkflowEffect, { type: "subagent" }>;
	signal?: AbortSignal;
}
