import { App, PluginSettingTab, Setting, debounce, type SettingDefinitionGroup, type SettingDefinitionItem } from "obsidian";
import type PgnSpeakPlugin from "./main.ts";
import { DEFAULT_SCRIPT_SETTINGS, type AnnotationLevel, type ScriptSettings } from "./core/script.ts";
import type { LetterStyle, PawnStyle } from "./core/speech.ts";
import { canSpeak } from "./speak.ts";

// The same settings as the web app (src/web/settings.ts in pgn-speak), saved with the plugin's data.
export interface PgnSpeakSettings extends ScriptSettings {
	rate: number;
	voiceURI: string;
	waitBetweenMoves: boolean;
	showMoves: boolean; // shown by default in every block; each block has its own button too
	showBoard: boolean;
	flipBoard: boolean;
	warnedPgnClash: boolean; // not a setting: the "another plugin shows pgn blocks" notice was shown once
}

export const DEFAULT_SETTINGS: PgnSpeakSettings = {
	...DEFAULT_SCRIPT_SETTINGS,
	rate: 0.9,
	voiceURI: "",
	waitBetweenMoves: false,
	showMoves: false,
	showBoard: false,
	flipBoard: false,
	warnedPgnClash: false,
};

/** Only keep known keys whose type matches the default. */
export function cleanSettings(saved: unknown): PgnSpeakSettings {
	const out: PgnSpeakSettings = { ...DEFAULT_SETTINGS };
	if (!saved || typeof saved !== "object") return out;
	const s = saved as Record<string, unknown>;
	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PgnSpeakSettings)[]) {
		if (typeof s[key] === typeof DEFAULT_SETTINGS[key]) (out as unknown as Record<string, unknown>)[key] = s[key];
	}
	return out;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

// The settings tab, described once. Obsidian 1.13+ draws it from getSettingDefinitions()
// (which also puts the settings in Obsidian's settings search); older versions call
// display(), which draws the same rows with Setting.
type ToggleKey = "waitBetweenMoves" | "squareComma" | "sayIntro" | "sayMoveNumbers" | "sayColour" | "showMoves" | "showBoard" | "flipBoard";
type SliderKey = "pauseBetweenMovesMs" | "pauseAfterColourMs" | "rate";
type DropdownKey = "voiceURI" | "pawns" | "letters" | "annotations" | "alternativeLength";
type Key = ToggleKey | SliderKey | DropdownKey;

type Row =
	| { kind: "noSpeech"; name: string; desc: string }
	| { kind: "note"; name: string; desc: string }
	| { kind: "heading"; name: string }
	| { kind: "toggle"; key: ToggleKey; name: string; desc?: string }
	| { kind: "slider"; key: SliderKey; name: string; min: number; max: number; step: number; format: (v: number) => string }
	| { kind: "dropdown"; key: DropdownKey; name: string; desc?: string; options: () => Record<string, string> };

const SLIDER_KEYS = new Set<Key>(["pauseBetweenMovesMs", "pauseAfterColourMs", "rate"]);

function voiceOptions(): Record<string, string> {
	const out: Record<string, string> = { "": "Default voice" };
	for (const v of sortedVoices()) out[v.voiceURI] = `${v.name} (${v.lang})`;
	return out;
}

const ROWS: Row[] = [
	{
		kind: "noSpeech",
		name: "Speech not available",
		desc: "Obsidian can't speak text on this device, so games can't be read aloud here. The board and move list still work.",
	},

	{ kind: "heading", name: "Timing" },
	{ kind: "slider", key: "pauseBetweenMovesMs", name: "Pause between moves", min: 0, max: 20000, step: 500, format: seconds },
	{ kind: "slider", key: "pauseAfterColourMs", name: "Pause after the move number and colour", min: 0, max: 3000, step: 100, format: seconds },
	{ kind: "slider", key: "rate", name: "Speaking speed", min: 0.5, max: 1.5, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
	{ kind: "toggle", key: "waitBetweenMoves", name: "Wait for me after each move", desc: "Stop after every move until you press play or next." },

	{ kind: "heading", name: "Speech" },
	{ kind: "dropdown", key: "voiceURI", name: "Voice", options: voiceOptions },
	{ kind: "dropdown", key: "pawns", name: "Pawn moves", options: () => ({ "pawn-to": "\"Pawn to e4\"", square: "\"e4\"" }) },
	{
		kind: "dropdown",
		key: "letters",
		name: "Square letters",
		options: () => ({ letters: "Letters (e4)", spelled: "Spelled out (ee 4)", nato: "Phonetic (echo 4)" }),
	},
	{ kind: "toggle", key: "squareComma", name: "Short pause between letter and number" },
	{ kind: "toggle", key: "sayIntro", name: "Say players, event and date first" },
	{ kind: "toggle", key: "sayMoveNumbers", name: "Say move numbers" },
	{ kind: "toggle", key: "sayColour", name: "Say \"White\" and \"Black\"" },

	{ kind: "heading", name: "Annotations" },
	{
		kind: "dropdown",
		key: "annotations",
		name: "Point out",
		desc: "Uses the ?, ?? and ?! marks (or Lichess \"Blunder.\" comments) and the first variation after them. Lichess annotated downloads work well.",
		options: () => ({
			off: "Nothing (main line only)",
			blunders: "Blunders (??)",
			mistakes: "Blunders and mistakes (?)",
			inaccuracies: "Also inaccuracies (?!)",
		}),
	},
	{
		kind: "dropdown",
		key: "alternativeLength",
		name: "Better line to read",
		options: () => ({ 0: "Don't read it", 1: "One move", 2: "Two moves", 3: "Three moves" }),
	},

	{ kind: "heading", name: "Check your visualisation" },
	{
		kind: "note",
		name: "Shown in every block",
		desc: "Shown in every block by default. Each block also has its own \"Board\" and \"Moves\" buttons.",
	},
	{ kind: "toggle", key: "showMoves", name: "Show moves as text" },
	{ kind: "toggle", key: "showBoard", name: "Show board" },
	{ kind: "toggle", key: "flipBoard", name: "Black at the bottom" },
];

export class PgnSpeakSettingTab extends PluginSettingTab {
	// Save once a slider stops moving: each save rebuilds a playing game from its current move.
	private saveSoon = debounce(() => void this.plugin.saveSettings(), 400, true);

	constructor(app: App, private plugin: PgnSpeakPlugin) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const out: SettingDefinitionItem[] = [];
		let group: SettingDefinitionGroup | null = null;
		for (const row of ROWS) {
			if (row.kind === "heading") {
				group = { type: "group", heading: row.name, items: [] };
				out.push(group);
				continue;
			}
			const def: SettingDefinitionItem =
				row.kind === "noSpeech"
					? {
						name: row.name,
						visible: () => !canSpeak(),
						render: (setting) => {
							setting.setName(row.name).setDesc(row.desc);
							setting.descEl.addClass("pgn-speak-error");
						},
					}
				: row.kind === "note" ? { name: row.name, desc: row.desc }
				: row.kind === "toggle" ? { name: row.name, desc: row.desc, control: { type: "toggle", key: row.key } }
				: row.kind === "slider"
					? {
						name: row.name,
						control: { type: "slider", key: row.key, min: row.min, max: row.max, step: row.step, displayFormat: row.format },
					}
				: { name: row.name, desc: row.desc, control: { type: "dropdown", key: row.key, options: row.options() } };
			if (group) group.items!.push(def);
			else out.push(def);
		}
		return out;
	}

	getControlValue(key: string): unknown {
		return this.read(key as Key);
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		this.write(key as Key, value);
		if (SLIDER_KEYS.has(key as Key)) this.saveSoon();
		else await this.plugin.saveSettings();
	}

	// For Obsidian before 1.13, which doesn't use getSettingDefinitions().
	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const row of ROWS) {
			if (row.kind === "noSpeech") {
				if (!canSpeak()) containerEl.createEl("p", { text: row.desc, cls: "pgn-speak-error" });
			} else if (row.kind === "note") {
				containerEl.createEl("p", { text: row.desc, cls: "setting-item-description" });
			} else if (row.kind === "heading") {
				new Setting(containerEl).setHeading().setName(row.name);
			} else if (row.kind === "toggle") {
				const setting = new Setting(containerEl).setName(row.name);
				if (row.desc) setting.setDesc(row.desc);
				setting.addToggle((t) => t.setValue(this.read(row.key) as boolean).onChange((v) => this.setControlValue(row.key, v)));
			} else if (row.kind === "slider") {
				// The slider's value is shown in its description.
				const value = this.read(row.key) as number;
				const setting = new Setting(containerEl).setName(row.name).setDesc(row.format(value));
				setting.addSlider((sl) =>
					sl.setLimits(row.min, row.max, row.step).setValue(value).onChange((v) => {
						setting.setDesc(row.format(v));
						void this.setControlValue(row.key, v);
					}),
				);
			} else {
				const setting = new Setting(containerEl).setName(row.name);
				if (row.desc) setting.setDesc(row.desc);
				setting.addDropdown((d) =>
					d.addOptions(row.options())
						.setValue(this.read(row.key) as string)
						.onChange((v) => this.setControlValue(row.key, v)),
				);
			}
		}
	}

	/** The value a control shows: booleans for toggles, numbers for sliders, option keys for dropdowns. */
	private read(key: Key): boolean | number | string {
		const s = this.plugin.settings;
		switch (key) {
			// A saved voice that this device doesn't have shows as the default voice.
			case "voiceURI": return s.voiceURI in voiceOptions() ? s.voiceURI : "";
			case "alternativeLength": return String(s.alternativeLength);
			default: return s[key];
		}
	}

	private write(key: Key, value: unknown) {
		const s = this.plugin.settings;
		switch (key) {
			case "alternativeLength": s.alternativeLength = Number(value); break;
			case "voiceURI": s.voiceURI = value as string; break;
			case "pawns": s.pawns = value as PawnStyle; break;
			case "letters": s.letters = value as LetterStyle; break;
			case "annotations": s.annotations = value as AnnotationLevel; break;
			case "pauseBetweenMovesMs": case "pauseAfterColourMs": case "rate": s[key] = value as number; break;
			default: s[key] = value as boolean;
		}
	}
}

export function sortedVoices(): SpeechSynthesisVoice[] {
	if (!canSpeak()) return [];
	const lang = navigator.language.slice(0, 2);
	const rank = (v: SpeechSynthesisVoice) => (v.lang.startsWith(lang) ? 0 : v.lang.startsWith("en") ? 1 : 2);
	return [...speechSynthesis.getVoices()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
