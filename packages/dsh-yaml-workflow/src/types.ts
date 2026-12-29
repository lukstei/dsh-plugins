/**
 * PURPOSE: Data contracts, Zod schemas, and protocol types for dsh-workflow-runner.
 * ALLOWED: Only type definitions, Zod schemas, and type-level helpers.
 * FORBIDDEN: No I/O, no filesystem, no runtime state, no network, no side effects.
 */

import type {} from "@deepseek-ai/dsh-llm/types";
import type { JsonSchemaNode, ObjectJsonSchema } from "@deepseek-ai/dsh-tools";
import { z } from "zod";

export type { JsonSchemaNode, ObjectJsonSchema };

export interface SubagentDispatchResult {
	outputText: string;
	structured?: unknown;
}

/** Freshness snapshot of a file output path captured before initial dispatch. */
export interface FileSnapshot {
	size: number;
	mtimeMs: number;
	ino: number;
}

// --- DSH LLM Message Source Augmentation ---

declare module "@deepseek-ai/dsh-llm/types" {
	interface MessageSourceMap {
		workflow: {
			kind: "workflow";
			form: "notice";
			summary: string;
		};
	}
}

// --- Workflow YAML Schema (Strict Typing & Discriminated Union) ---

const FlatChoiceMappingSchema = z
	.record(z.string().min(1, "Choice key cannot be empty"), z.string())
	.refine((val) => Object.keys(val).length > 0, {
		message: "Choice mapping cannot be empty",
	});

const NestedChoiceMappingSchema = z
	.record(
		z.string().min(1, "Derived argument name cannot be empty"),
		z
			.record(z.string().min(1, "Choice key cannot be empty"), z.string())
			.refine((val) => Object.keys(val).length > 0, {
				message: "Choice mapping cannot be empty",
			}),
	)
	.refine((val) => Object.keys(val).length > 0, {
		message: "Choice mapping cannot be empty",
	});

export const ChoiceMappingSchema = z.union([
	FlatChoiceMappingSchema,
	NestedChoiceMappingSchema,
]);
export type ChoiceMapping = z.infer<typeof ChoiceMappingSchema>;

export const WorkflowArgSchema = z
	.discriminatedUnion("type", [
		z
			.object({
				type: z.literal("string"),
				description: z.string().optional(),
				default: z.string().optional(),
				required: z.boolean().optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("choice"),
				description: z.string().optional(),
				choices: z
					.array(z.string().min(1, "Choice values cannot be empty"))
					.min(1, "Choice argument must define at least one option"),
				default: z.string().optional(),
				required: z.boolean().optional(),
				mapping: ChoiceMappingSchema.optional(),
				mappings: ChoiceMappingSchema.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("bool"),
				description: z.string().optional(),
				default: z.union([z.boolean(), z.string()]).optional(),
				required: z.boolean().optional(),
			})
			.strict(),
	])
	.refine(
		(data) => {
			if (data.type === "choice" && data.default !== undefined) {
				return data.choices.includes(data.default);
			}
			if (data.type === "bool" && data.default !== undefined) {
				if (typeof data.default === "boolean") return true;
				if (typeof data.default === "string") {
					const lower = data.default.trim().toLowerCase();
					return lower === "true" || lower === "false";
				}
				return false;
			}
			return true;
		},
		{
			message: "Default value must be valid for the specified argument type",
			path: ["default"],
		},
	)
	.refine(
		(data) => {
			if (
				data.type === "choice" &&
				data.mapping !== undefined &&
				data.mappings !== undefined
			) {
				return false;
			}
			return true;
		},
		{
			message: "Cannot specify both 'mapping' and 'mappings'",
			path: ["mappings"],
		},
	);

export type WorkflowArg = z.infer<typeof WorkflowArgSchema>;

/** Semantic names of agent capabilities a subagent can run with. Subagents get none unless a step or the plugin config asks for them. */
export const SUBAGENT_CAPABILITY_NAMES = ["agents-md", "skills"] as const;
export type SubagentCapability = (typeof SUBAGENT_CAPABILITY_NAMES)[number];

export const SubagentConfigSchema = z.object({
	provider: z.string().min(1, "Provider name cannot be empty").optional(),
	llmProvider: z
		.string()
		.min(1, "LLM provider name cannot be empty")
		.optional(),
	preset: z.string().min(1, "Preset name cannot be empty").optional(),
	with: z
		.array(z.enum(SUBAGENT_CAPABILITY_NAMES))
		.min(1, "'with' must list at least one capability")
		.optional(),
	model: z.string().min(1, "Model name cannot be empty").optional(),
	thinking: z.string().min(1, "Thinking level cannot be empty").optional(),
});

export type SubagentConfig = z.infer<typeof SubagentConfigSchema>;

/**
 * YAML object form of a step's `subagent`. `model` takes the same shorthand as the string form
 * ([@preset/][llmProvider/]model[:thinking]); preset, LLM provider and thinking are only expressible there.
 */
export const SubagentStepSchema = z.strictObject({
	provider: SubagentConfigSchema.shape.provider,
	with: SubagentConfigSchema.shape.with,
	model: SubagentConfigSchema.shape.model,
});
export type SubagentStep = z.infer<typeof SubagentStepSchema>;

/** Full model route a configured shortcut expands to. */
export interface ModelShortcutRoute {
	llmProvider: string;
	model: string;
	thinking?: string;
}

/** Configured model shortcuts keyed by their short name. */
export type ModelShortcutMap = Record<string, ModelShortcutRoute>;

export const FileOutputBaseSchema = z.enum(["scratch", "workspace"]);
export type FileOutputBase = z.infer<typeof FileOutputBaseSchema>;

export const StepOutputDefSchema = z
	.discriminatedUnion("type", [
		z.object({
			type: z.literal("file"),
			path: z.string().min(1, "File path cannot be empty"),
			base: FileOutputBaseSchema.optional(),
		}),
		z.object({
			type: z.literal("string"),
			description: z.string().optional(),
		}),
		z.object({
			type: z.literal("list"),
			description: z.string().optional(),
			min: z.number().int().nonnegative().optional(),
			max: z.number().int().nonnegative().optional(),
		}),
	])
	.refine(
		(data) => {
			if (data.type === "list") {
				if (
					data.min !== undefined &&
					data.max !== undefined &&
					data.min > data.max
				) {
					return false;
				}
			}
			return true;
		},
		{
			message: "'min' cannot be greater than 'max'",
			path: ["min"],
		},
	);

export type StepOutputDef = z.infer<typeof StepOutputDefSchema>;

export const StepOutputsMapSchema = z.record(
	z.string().min(1, "Output name cannot be empty"),
	StepOutputDefSchema,
);
export type StepOutputsMap = z.infer<typeof StepOutputsMapSchema>;

// --- Workflow File YAML Schema (External Contract) ---
// Note: In YAML file format, subagents are declared via `subagent:` on a prompt step.
// The `kind: "subagent"` step variant is an internal normalized runtime type only,
// produced during preprocessing.
export const WorkflowFileStepSchema = z.union([
	z.string().min(1, "Prompt cannot be empty"),
	z
		.looseObject({
			kind: z.literal("prompt").optional(),
			name: z.string().optional(),
			if: z.string().min(1, "If condition cannot be empty").optional(),
			prompt: z.string().min(1, "Prompt cannot be empty"),
			gate: z
				.union([
					z.boolean(),
					z.string().min(1, "Gate description cannot be empty"),
				])
				.optional(),
			subagent: z
				.union([
					z.boolean(),
					z.string().trim().min(1, "Subagent descriptor cannot be empty"),
					SubagentStepSchema,
				])
				.optional(),
			foreach: z.string().min(1, "Foreach cannot be empty").optional(),
			outputs: StepOutputsMapSchema.optional(),
			output: z.string().min(1, "Output name cannot be empty").optional(),
		})
		.refine(
			(data) => !(data.output !== undefined && data.outputs !== undefined),
			{ message: "Step cannot declare both 'output' and 'outputs'" },
		)
		.refine(
			(data) =>
				!(
					data.output !== undefined &&
					(data.subagent === undefined || data.subagent === false)
				),
			{ message: "'output' is only allowed on subagent steps" },
		)
		.refine(
			(data) =>
				!(
					data.foreach !== undefined &&
					(data.subagent === undefined || data.subagent === false)
				),
			{ message: "'foreach' is only allowed on subagent steps" },
		)
		.refine(
			(data) => {
				const isSubagent =
					data.subagent !== undefined && data.subagent !== false;
				if (!isSubagent || !data.outputs) return true;
				return Object.values(data.outputs).every((def) => def.type !== "list");
			},
			{ message: "Subagent steps cannot declare outputs of type 'list'" },
		)
		.refine(
			(data) => {
				const isForeachSubagent =
					data.foreach !== undefined &&
					data.subagent !== undefined &&
					data.subagent !== false;
				if (!isForeachSubagent || !data.outputs) return true;
				return Object.values(data.outputs).every(
					(def) => def.type === "string",
				);
			},
			{ message: "Foreach subagent steps only support string outputs" },
		),
	z
		.looseObject({
			kind: z.literal("print").optional(),
			name: z.string().optional(),
			if: z.string().min(1, "If condition cannot be empty").optional(),
			text: z.string().min(1, "Text cannot be empty"),
		})
		.refine((data) => !("output" in data && data.output !== undefined), {
			message: "'output' is only allowed on subagent steps",
		})
		.refine((data) => !("foreach" in data && data.foreach !== undefined), {
			message: "'foreach' is only allowed on subagent steps",
		}),
	z
		.looseObject({
			name: z.string().optional(),
			if: z.string().min(1, "If condition cannot be empty").optional(),
			print: z.string().min(1, "Text cannot be empty"),
		})
		.refine((data) => !("output" in data && data.output !== undefined), {
			message: "'output' is only allowed on subagent steps",
		})
		.refine((data) => !("foreach" in data && data.foreach !== undefined), {
			message: "'foreach' is only allowed on subagent steps",
		}),
	z
		.looseObject({
			name: z.string().optional(),
			if: z.string().min(1, "If condition cannot be empty").optional(),
			gate: z.union([
				z.boolean(),
				z.string().min(1, "Gate description cannot be empty"),
			]),
			outputs: StepOutputsMapSchema.optional(),
		})
		.refine(
			(data) =>
				!("output" in data && data.output !== undefined) &&
				!("prompt" in data && data.prompt !== undefined),
			{
				message: "'output' is only allowed on subagent steps",
			},
		)
		.refine((data) => !("foreach" in data && data.foreach !== undefined), {
			message: "'foreach' is only allowed on subagent steps",
		}),
]);

export type WorkflowFileStep = z.infer<typeof WorkflowFileStepSchema>;

export const WorkflowFileSchema = z
	.object({
		name: z.string().optional(),
		title: z.string().optional(),
		description: z.string().optional(),
		args: z.record(z.string(), WorkflowArgSchema).optional(),
		steps: z
			.array(WorkflowFileStepSchema)
			.min(1, "Workflow must contain at least one step"),
	})
	.strict();

export type WorkflowFile = z.infer<typeof WorkflowFileSchema>;

// --- Preprocessed Workflow Types (Internal Runtime Model) ---

export type WorkflowStepOutputDef =
	| {
			type: "file";
			path: string;
			base: FileOutputBase;
	  }
	| {
			type: "string";
			description?: string;
	  }
	| {
			type: "list";
			description?: string;
			min?: number;
			max?: number;
	  };

export type WorkflowStepOutputsMap = Record<string, WorkflowStepOutputDef>;

export type WorkflowStep =
	| {
			kind: "prompt";
			name: string;
			if?: string;
			prompt: string;
			gate?: string | boolean;
			isSoloGate?: boolean;
			outputs?: WorkflowStepOutputsMap;
	  }
	| {
			kind: "subagent";
			name: string;
			if?: string;
			prompt: string;
			config: SubagentConfig;
			rawSubagent?: string;
			foreach?: string;
			gate?: string | boolean;
			outputs?: WorkflowStepOutputsMap;
			output?: string;
	  }
	| {
			kind: "print";
			name: string;
			if?: string;
			text: string;
	  };

export interface WorkflowDocument {
	name?: string;
	title?: string;
	description?: string;
	args: Record<string, WorkflowArg>;
	steps: WorkflowStep[];
}

// --- Workflow Invocation & Dynamic State ---

export interface WorkflowInvocation {
	targetPath: string;
	runId: string;
	// edge case: not every test or persisted definition records the original input.
	rawInput?: string;
	resolvedArgs: Record<string, string>;
}

export interface ParsedInvocation {
	targetPath: string;
	explicitArgs: Record<string, string>;
	implicitInstructions: string;
}

export interface FormatStepPromptOutputRequirement {
	name: string;
	type: "file" | "string" | "list";
	resolvedPath?: string;
	description?: string;
	min?: number;
	max?: number;
}

export interface FormatStepPromptOptions {
	stepIndex: number;
	totalSteps: number;
	stepName: string;
	workflowName?: string;
	prompt: string;
	isResumedStep: boolean;
	instructions?: string;
	outputRequirements?: FormatStepPromptOutputRequirement[];
}

export type WorkflowEffect =
	| {
			type: "prompt";
			promptText: string;
			stepLabel: string;
	  }
	| {
			type: "subagent";
			promptText: string;
			stepLabel: string;
			config: SubagentConfig;
			outputs?: WorkflowStepOutputsMap;
			output?: string;
			resolvedOutputPaths?: Record<string, string>;
			/** Parent run/step scope for durable `wf-subagent-output` records. */
			outputContract?: {
				runId: string;
				stepKey: string;
			};
			/** Child session to continue instead of starting a fresh one (retry of a failed item). */
			resumeChildId?: string;
			/** Derived preset the continued child was created with, restored when the registry lost it. */
			resumePresetId?: string;
			/** Base preset that derived preset was built from (absent on older checkpoints). */
			resumePresetBase?: string;
			/** Capabilities that derived preset dropped (absent on older checkpoints). */
			resumePresetDropped?: SubagentCapability[];
	  };

export interface WorkflowParamSummary {
	name: string;
	description?: string;
	type: "string" | "choice" | "bool";
	required: boolean;
	default?: string;
	choices?: string[];
}

export interface WorkflowSummary {
	target: string;
	name?: string;
	description?: string;
	params: WorkflowParamSummary[];
}

export interface WorkflowGroup {
	title: string;
	workflows: WorkflowSummary[];
}
