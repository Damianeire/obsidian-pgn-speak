import { App, PluginSettingTab, Setting, debounce } from "obsidian";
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

export class PgnSpeakSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: PgnSpeakPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		if (!canSpeak()) {
			containerEl.createEl("p", {
				text: "Obsidian can't speak text on this device, so games can't be read aloud here. The board and move list still work.",
				cls: "pgn-speak-error",
			});
		}

		new Setting(containerEl).setHeading().setName("Timing");
		this.slider("Pause between moves", "pauseBetweenMovesMs", 0, 20000, 500, seconds);
		this.slider("Pause after the move number and colour", "pauseAfterColourMs", 0, 3000, 100, seconds);
		this.slider("Speaking speed", "rate", 0.5, 1.5, 0.05, (v) => `${v.toFixed(2)}×`);
		new Setting(containerEl)
			.setName("Wait for me after each move")
			.setDesc("Stop after every move until you press play or next.")
			.addToggle((t) => t.setValue(s.waitBetweenMoves).onChange((v) => this.save(() => (s.waitBetweenMoves = v))));

		new Setting(containerEl).setHeading().setName("Speech");
		new Setting(containerEl)
			.setName("Voice")
			.addDropdown((d) => {
				d.addOption("", "Default voice");
				for (const v of sortedVoices()) d.addOption(v.voiceURI, `${v.name} (${v.lang})`);
				d.setValue(s.voiceURI);
				if (d.getValue() !== s.voiceURI) d.setValue("");
				d.onChange((v) => this.save(() => (s.voiceURI = v)));
			});
		new Setting(containerEl)
			.setName("Pawn moves")
			.addDropdown((d) =>
				d.addOption("pawn-to", "\"Pawn to e4\"")
					.addOption("square", "\"e4\"")
					.setValue(s.pawns)
					.onChange((v) => this.save(() => (s.pawns = v as PawnStyle))),
			);
		new Setting(containerEl)
			.setName("Square letters")
			.addDropdown((d) =>
				d.addOption("letters", "Letters (e4)")
					.addOption("spelled", "Spelled out (ee 4)")
					.addOption("nato", "Phonetic (echo 4)")
					.setValue(s.letters)
					.onChange((v) => this.save(() => (s.letters = v as LetterStyle))),
			);
		this.toggle("Short pause between letter and number", "squareComma");
		this.toggle("Say players, event and date first", "sayIntro");
		this.toggle("Say move numbers", "sayMoveNumbers");
		this.toggle("Say \"White\" and \"Black\"", "sayColour");

		new Setting(containerEl).setHeading().setName("Annotations");
		new Setting(containerEl)
			.setName("Point out")
			.setDesc("Uses the ?, ?? and ?! marks (or Lichess \"Blunder.\" comments) and the first variation after them. Lichess annotated downloads work well.")
			.addDropdown((d) =>
				d.addOption("off", "Nothing (main line only)")
					.addOption("blunders", "Blunders (??)")
					.addOption("mistakes", "Blunders and mistakes (?)")
					.addOption("inaccuracies", "Also inaccuracies (?!)")
					.setValue(s.annotations)
					.onChange((v) => this.save(() => (s.annotations = v as AnnotationLevel))),
			);
		new Setting(containerEl)
			.setName("Better line to read")
			.addDropdown((d) =>
				d.addOption("0", "Don't read it")
					.addOption("1", "One move")
					.addOption("2", "Two moves")
					.addOption("3", "Three moves")
					.setValue(String(s.alternativeLength))
					.onChange((v) => this.save(() => (s.alternativeLength = Number(v)))),
			);

		new Setting(containerEl).setHeading().setName("Check your visualisation");
		containerEl.createEl("p", {
			text: "Shown in every block by default. Each block also has its own \"Board\" and \"Moves\" buttons.",
			cls: "setting-item-description",
		});
		this.toggle("Show moves as text", "showMoves");
		this.toggle("Show board", "showBoard");
		this.toggle("Black at the bottom", "flipBoard");
	}

	private toggle(name: string, key: "squareComma" | "sayIntro" | "sayMoveNumbers" | "sayColour" | "showMoves" | "showBoard" | "flipBoard") {
		const s = this.plugin.settings;
		new Setting(this.containerEl)
			.setName(name)
			.addToggle((t) => t.setValue(s[key]).onChange((v) => this.save(() => (s[key] = v))));
	}

	// The slider's value is shown in its description.
	private slider(name: string, key: "pauseBetweenMovesMs" | "pauseAfterColourMs" | "rate", min: number, max: number, step: number, format: (v: number) => string) {
		const s = this.plugin.settings;
		const setting = new Setting(this.containerEl).setName(name).setDesc(format(s[key]));
		// Save once the slider stops moving: each save rebuilds a playing game from its current move.
		const save = debounce((v: number) => void this.save(() => (s[key] = v)), 400, true);
		setting.addSlider((sl) =>
			sl.setLimits(min, max, step).setValue(s[key]).onChange((v) => {
				setting.setDesc(format(v));
				save(v);
			}),
		);
	}

	private async save(change: () => void) {
		change();
		await this.plugin.saveSettings();
	}
}

export function sortedVoices(): SpeechSynthesisVoice[] {
	if (!canSpeak()) return [];
	const lang = navigator.language.slice(0, 2);
	const rank = (v: SpeechSynthesisVoice) => (v.lang.startsWith(lang) ? 0 : v.lang.startsWith("en") ? 1 : 2);
	return [...speechSynthesis.getVoices()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
