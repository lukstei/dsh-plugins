/**
 * PURPOSE: Type contracts for the in-memory workflow test runner's behavior hooks.
 * CONTRACT: Zero runtime dependencies except pure TypeScript interfaces.
 */

import type { SubagentErrorCode } from "@deepseek-ai/dsh-subagent";
import type { SubagentConfig, WorkflowEffect } from "../types.ts";

export interface PromptInterruptionBehavior {
	readonly stepIndex?: number;
	readonly abort?: boolean;
	readonly pause?: boolean;
	readonly error?: string;
	/** Ends the turn without an abort signal, modeling a user stop (D3). */
	readonly stopped?: boolean;
}

export interface SubagentBehavior {
	readonly outputs?: Record<string, string>;
	readonly defaultOutput?: string;
	readonly structured?: Record<string, unknown> | null;
	readonly structuredOutputs?: Record<string, Record<string, unknown>>;
	readonly throwAtStepIndex?: number;
	readonly errorMessage?: string;
	readonly abortAtStepIndex?: number;
	readonly pauseAtStepIndex?: number;
	/** Whether the simulated provider accepts a reserved child id for a continuation. */
	readonly continuationSupport?: "supported" | "unsupported";
	/**
	 * Failure of a continuation attempt (a dispatch carrying `resumeChildId`):
	 * `resumability` is a coded `SubagentError`, `other` a plain error.
	 */
	readonly continuationFailure?:
		| {
				readonly kind: "resumability";
				readonly code: SubagentErrorCode;
				readonly message?: string;
		  }
		| { readonly kind: "other"; readonly message: string };
	/** Provider-style failures keyed by dispatch ordinal, so a retry can succeed. */
	readonly failures?: Record<
		string,
		{
			readonly stopReason: "error" | "max-tokens" | "refusal";
			readonly diagnostic?: string;
		}
	>;
}

export interface AgentBehavior {
	readonly initiallyBusy?: boolean;
	readonly resolveBusyAfterMs?: number;
	readonly abortWhileBusy?: boolean;
	readonly preExistingTitle?: string;
	readonly whenIdleError?: string;
}

export interface OutputSimulation {
	readonly stepIndex?: number;
	readonly attempt?: number;
	readonly file?: {
		readonly path: string;
		readonly content: string;
		readonly base?: "scratch" | "workspace";
	};
	readonly string?: {
		readonly name: string;
		readonly value: string;
	};
	readonly list?: {
		readonly name: string;
		readonly value: string | readonly string[];
	};
}

export interface WorkflowRunnerBehavior {
	readonly promptInterruption?: PromptInterruptionBehavior;
	readonly abortBeforeComplete?: boolean;
	readonly subagent?: SubagentBehavior;
	readonly agent?: AgentBehavior;
	readonly initialEvents?: readonly {
		readonly type: string;
		readonly data?: unknown;
	}[];
	readonly missingSessionId?: boolean;
	readonly outputs?: readonly OutputSimulation[];
	readonly subagentRouteValidation?: (
		config: SubagentConfig,
		signal?: AbortSignal,
	) => string | undefined;
}

export interface DispatchedSubagentInvocation {
	readonly effect: Extract<WorkflowEffect, { type: "subagent" }>;
	readonly signal?: AbortSignal;
}
