export type SoundEvent = "attention" | "sessionDone" | "allDone";

export const DEFAULT_VOLUME = 0.3;

let sharedContext: AudioContext | undefined;

function audioContext(): AudioContext | undefined {
	const AudioCtx =
		window.AudioContext ||
		(window as unknown as { webkitAudioContext: typeof AudioContext })
			.webkitAudioContext;
	if (!AudioCtx) return undefined;
	sharedContext ??= new AudioCtx();
	// edge case: Firefox hands back a suspended context; notes scheduled on a frozen clock never fire
	if (sharedContext.state === "suspended") {
		void sharedContext.resume().catch(() => {});
	}
	return sharedContext;
}

function playNote(
	ctx: AudioContext,
	freq: number,
	startOffset: number,
	duration: number,
	volume: number,
	type: OscillatorType = "sine",
	attack = 0.015,
): void {
	const start = ctx.currentTime + startOffset;
	const end = start + duration;

	const osc = ctx.createOscillator();
	const gain = ctx.createGain();
	osc.type = type;
	osc.frequency.setValueAtTime(freq * 0.99, start);
	osc.frequency.exponentialRampToValueAtTime(freq, start + 0.02);

	gain.gain.setValueAtTime(0.0001, start);
	gain.gain.exponentialRampToValueAtTime(volume, start + attack);
	gain.gain.exponentialRampToValueAtTime(0.0001, end);

	osc.connect(gain);
	gain.connect(ctx.destination);
	osc.start(start);
	osc.stop(end);
}

export function playSound(
	event: SoundEvent,
	masterVolume = DEFAULT_VOLUME,
): void {
	try {
		const ctx = audioContext();
		if (!ctx) return;

		switch (event) {
			case "attention":
				// Descending interval (A5 -> C5) to contrast with completion chimes
				playNote(ctx, 880.0, 0.0, 0.22, 0.14 * masterVolume, "triangle");
				playNote(ctx, 523.25, 0.11, 0.35, 0.12 * masterVolume, "triangle");
				break;

			case "sessionDone":
				// Softer, lower ascending fifth (E4 -> B4) with a gentler attack
				playNote(ctx, 329.63, 0.0, 0.32, 0.1 * masterVolume, "sine", 0.035);
				playNote(ctx, 493.88, 0.1, 0.45, 0.09 * masterVolume, "sine", 0.035);
				break;

			case "allDone":
				playNote(ctx, 523.25, 0.0, 0.35, 0.13 * masterVolume);
				playNote(ctx, 659.25, 0.09, 0.4, 0.14 * masterVolume);
				playNote(ctx, 783.99, 0.18, 0.65, 0.15 * masterVolume);
				break;
		}
	} catch {
		// Suppressed when browser policy blocks audio before user interaction
	}
}
