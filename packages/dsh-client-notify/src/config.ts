import type { Volatile } from "@deepseek-ai/cordis";

/** Per-event toggles for a single alert channel (desktop notifications or chimes). */
export interface NotifyEventsConfig {
	stop: boolean;
	permission: boolean;
	question: boolean;
	error: boolean;
}

/** Shared Host/Client configuration for `@lukstei/dsh-client-notify`. */
export interface NotifyConfig {
	/** Which events show a browser/desktop notification. */
	notifications: Volatile<NotifyEventsConfig>;
	/** Which events play a synthesized chime. */
	sound: Volatile<NotifyEventsConfig>;
}

export const DEFAULT_NOTIFY_EVENTS: Readonly<NotifyEventsConfig> = {
	stop: true,
	permission: true,
	question: true,
	error: true,
};
