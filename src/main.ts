import { MarkdownView, Notice, Plugin, type MarkdownPostProcessorContext } from "obsidian";
import { PgnSpeakSettingTab, cleanSettings, DEFAULT_SETTINGS, type PgnSpeakSettings } from "./settings.ts";
import { PgnBlock, type BlockAction } from "./block.ts";
import { canSpeak } from "./speak.ts";

export default class PgnSpeakPlugin extends Plugin {
	settings: PgnSpeakSettings = DEFAULT_SETTINGS;
	private blocks = new Set<PgnBlock>();
	// The block the commands act on: the last one played or clicked.
	private current: PgnBlock | null = null;

	async onload() {
		this.settings = cleanSettings(await this.loadData());
		this.addSettingTab(new PgnSpeakSettingTab(this.app, this));

		const processor = (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
			ctx.addChild(new PgnBlock(el, source, {
				settings: () => this.settings,
				register: (b) => this.blocks.add(b),
				unregister: (b) => {
					this.blocks.delete(b);
					if (this.current === b) this.current = null;
				},
				// Only one block speaks at a time: speechSynthesis is shared by the whole app.
				activate: (b) => {
					this.current = b;
					for (const other of this.blocks) if (other !== b) other.pause();
				},
			}));
		};
		this.registerMarkdownCodeBlockProcessor("pgn-speak", processor);
		try {
			this.registerMarkdownCodeBlockProcessor("pgn", processor);
		} catch {
			// Say so once, not at every start.
			if (!this.settings.warnedPgnClash) {
				this.settings.warnedPgnClash = true;
				void this.saveData(this.settings);
				new Notice("PGN Speak: another plugin already shows pgn blocks. Use ```pgn-speak blocks to hear games, or turn the other plugin off.");
			}
		}

		const commands: [BlockAction, string, string][] = [
			["toggle", "play-pause", "Play or pause"],
			["next", "next-move", "Next move"],
			["previous", "previous-move", "Previous move"],
			["repeat", "repeat-move", "Repeat move"],
			["restart", "restart-game", "Start the game again"],
		];
		for (const [action, id, name] of commands) {
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const block = this.targetBlock();
					if (!block) return false;
					if (!checking) block.act(action);
					return true;
				},
			});
		}

		if (canSpeak()) {
			// Voices load late in some engines.
			const onVoices = () => {
				for (const b of this.blocks) b.updateOptions();
			};
			speechSynthesis.addEventListener("voiceschanged", onVoices);
			this.register(() => speechSynthesis.removeEventListener("voiceschanged", onVoices));
		}
	}

	onunload() {
		if (canSpeak()) speechSynthesis.cancel();
		this.blocks.clear();
	}

	// The last block used, if it's still on screen; otherwise the first one in the open note.
	private targetBlock(): PgnBlock | null {
		if (this.current?.isShown()) return this.current;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return null;
		for (const b of this.blocks) if (b.isShown() && view.containerEl.contains(b.containerEl)) return b;
		return null;
	}

	async saveSettings() {
		await this.saveData(this.settings);
		for (const b of this.blocks) b.settingsChanged();
	}
}
