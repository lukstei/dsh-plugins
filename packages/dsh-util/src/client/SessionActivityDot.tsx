/**
 * The shared session activity dot: a decorative six-pixel indicator whose colour and
 * animation come from `SESSION_ACTIVITY_CSS`. The caller owns the state and any label.
 */
import type { SessionActivityState } from "./session-activity.ts";

/**
 * Purpose: Paint the activity dot for one session state.
 * @param props.state - the lane to paint, or `alert` when the session needs the user.
 * @returns the dot element, hidden from assistive technology; the caller names the state.
 */
export function SessionActivityDot({ state }: { state: SessionActivityState }) {
	return <span className={`dsh-activity-dot is-${state}`} aria-hidden="true" />;
}
