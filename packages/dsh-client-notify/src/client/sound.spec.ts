import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SoundModule = typeof import("./sound.ts");

type MockOscillator = {
	type: string;
	frequency: {
		setValueAtTime: ReturnType<typeof vi.fn>;
		exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
	};
	connect: ReturnType<typeof vi.fn>;
	start: ReturnType<typeof vi.fn>;
	stop: ReturnType<typeof vi.fn>;
};

type MockGain = {
	gain: {
		setValueAtTime: ReturnType<typeof vi.fn>;
		linearRampToValueAtTime: ReturnType<typeof vi.fn>;
		exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
	};
	connect: ReturnType<typeof vi.fn>;
};

describe("sound module", () => {
	let playSound: SoundModule["playSound"];
	let createdOscillators: MockOscillator[];
	let createdGains: MockGain[];
	let contexts: Array<{
		state: string;
		stateAtCreation: string;
		resume: ReturnType<typeof vi.fn>;
	}>;
	let contextState: "running" | "suspended";

	beforeEach(async () => {
		createdOscillators = [];
		createdGains = [];
		contexts = [];
		contextState = "suspended";

		class MockAudioContext {
			currentTime = 0;
			destination = {};
			state: "running" | "suspended";
			stateAtCreation: "running" | "suspended";
			resume = vi.fn(async () => {
				this.state = "running";
			});

			constructor() {
				this.state = contextState;
				this.stateAtCreation = contextState;
				contexts.push(this);
			}

			createOscillator() {
				const osc: MockOscillator = {
					type: "",
					frequency: {
						setValueAtTime: vi.fn(),
						exponentialRampToValueAtTime: vi.fn(),
					},
					connect: vi.fn().mockReturnThis(),
					start: vi.fn(),
					stop: vi.fn(),
				};
				createdOscillators.push(osc);
				return osc;
			}

			createGain() {
				const gain: MockGain = {
					gain: {
						setValueAtTime: vi.fn(),
						linearRampToValueAtTime: vi.fn(),
						exponentialRampToValueAtTime: vi.fn(),
					},
					connect: vi.fn().mockReturnThis(),
				};
				createdGains.push(gain);
				return gain;
			}
		}

		(globalThis as unknown as { window: unknown }).window = {
			AudioContext: MockAudioContext,
		};

		vi.resetModules();
		({ playSound } = await import("./sound.ts"));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		delete (globalThis as unknown as { window?: unknown }).window;
	});

	function expectNote(
		index: number,
		note: {
			freq: number;
			start: number;
			duration: number;
			volume: number;
			type: OscillatorType;
			attack?: number;
		},
	) {
		const osc = createdOscillators[index];
		const gain = createdGains[index];
		const attack = note.attack ?? 0.015;
		expect(osc.type).toBe(note.type);
		expect(osc.frequency.setValueAtTime).toHaveBeenCalledWith(
			note.freq * 0.99,
			note.start,
		);
		expect(osc.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(
			note.freq,
			note.start + 0.02,
		);
		expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.0001, note.start);
		expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
			1,
			note.volume,
			note.start + attack,
		);
		expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
			2,
			0.0001,
			note.start + note.duration,
		);
		expect(osc.connect).toHaveBeenCalledWith(gain);
		expect(osc.start).toHaveBeenCalledWith(note.start);
		expect(osc.stop).toHaveBeenCalledWith(note.start + note.duration);
	}

	it("resumes a suspended context before scheduling", () => {
		playSound("sessionDone");

		expect(contexts).toHaveLength(1);
		expect(contexts[0].stateAtCreation).toBe("suspended");
		expect(contexts[0].resume).toHaveBeenCalledTimes(1);
		expect(createdOscillators[0].start).toHaveBeenCalledWith(0);
	});

	it("reuses one context across sounds", () => {
		playSound("attention");
		playSound("sessionDone");
		playSound("allDone");

		expect(contexts).toHaveLength(1);
	});

	it("plays the attention chime as two descending triangle notes", () => {
		playSound("attention");

		expect(createdOscillators).toHaveLength(2);
		expect(createdGains).toHaveLength(2);
		expectNote(0, {
			freq: 880,
			start: 0,
			duration: 0.22,
			volume: 0.042,
			type: "triangle",
		});
		expectNote(1, {
			freq: 523.25,
			start: 0.11,
			duration: 0.35,
			volume: 0.036,
			type: "triangle",
		});
	});

	it("plays the session-done chime as two soft-attack sine notes", () => {
		playSound("sessionDone");

		expect(createdOscillators).toHaveLength(2);
		expect(createdGains).toHaveLength(2);
		expectNote(0, {
			freq: 329.63,
			start: 0,
			duration: 0.32,
			volume: 0.03,
			type: "sine",
			attack: 0.035,
		});
		expectNote(1, {
			freq: 493.88,
			start: 0.1,
			duration: 0.45,
			volume: 0.027,
			type: "sine",
			attack: 0.035,
		});
	});

	it("plays the all-done chime as three rising sine notes", () => {
		playSound("allDone");

		expect(createdOscillators).toHaveLength(3);
		expect(createdGains).toHaveLength(3);
		expectNote(0, {
			freq: 523.25,
			start: 0,
			duration: 0.35,
			volume: 0.039,
			type: "sine",
		});
		expectNote(1, {
			freq: 659.25,
			start: 0.09,
			duration: 0.4,
			volume: 0.042,
			type: "sine",
		});
		expectNote(2, {
			freq: 783.99,
			start: 0.18,
			duration: 0.65,
			volume: 0.045,
			type: "sine",
		});
	});

	it("lets the caller override the master volume", () => {
		playSound("allDone", 0.5);

		expect(
			createdGains[0].gain.exponentialRampToValueAtTime,
		).toHaveBeenNthCalledWith(1, 0.065, 0.015);
	});

	it("handles missing AudioContext gracefully", () => {
		(globalThis as unknown as { window: unknown }).window = {};

		expect(() => playSound("attention")).not.toThrow();
		expect(() => playSound("allDone")).not.toThrow();
	});

	it("handles a throwing AudioContext constructor gracefully", () => {
		(globalThis as unknown as { window: unknown }).window = {
			AudioContext: class {
				constructor() {
					throw new Error("blocked");
				}
			},
		};

		expect(() => playSound("attention")).not.toThrow();
	});
});
