// One pgn code block: a small player that reads the game aloud, with an
// optional board and move list for checking your visualisation.

import { MarkdownRenderChild, setIcon } from "obsidian";
import { parsePgn, type PgnGame } from "./core/pgn.ts";
import { replay, type Game } from "./core/game.ts";
import { buildScript, DEFAULT_SCRIPT_SETTINGS, playerName, qualityOf, type Cue } from "./core/script.ts";
import { renderBoard } from "./shared/board.ts";
import { Player, type PlayerOptions, type PlayerState } from "./shared/player.ts";
import type { PgnSpeakSettings } from "./settings.ts";
import { canSpeak } from "./speak.ts";

export type BlockAction = "toggle" | "next" | "previous" | "repeat" | "restart";

export interface BlockHost {
	settings(): PgnSpeakSettings;
	register(block: PgnBlock): void;
	unregister(block: PgnBlock): void;
	/** This block is being used: pause any other block and point the commands here. */
	activate(block: PgnBlock): void;
}

const SCRIPT_KEYS = Object.keys(DEFAULT_SCRIPT_SETTINGS) as (keyof typeof DEFAULT_SCRIPT_SETTINGS)[];

export class PgnBlock extends MarkdownRenderChild {
	private games: PgnGame[] = [];
	private game: Game | null = null;
	private cues: Cue[] = [];
	private player: Player | null = null;
	private state: PlayerState = "stopped";
	private shownPly = 0;
	// Script settings the cues were built with, to tell whether a settings change needs a rebuild.
	private scriptKey = "";
	// The player is only given the cues when this block is used: loading cancels speech,
	// which would cut off another block that is playing.
	private loaded = false;
	private startPly = 0;
	// Board and Moves buttons pressed on this block win over the settings.
	private clicked: { board?: boolean; moves?: boolean } = {};

	private ui!: {
		title: HTMLElement;
		select: HTMLSelectElement;
		message: HTMLElement;
		buttons: Record<BlockAction, HTMLButtonElement>;
		boardToggle: HTMLButtonElement;
		movesToggle: HTMLButtonElement;
		position: HTMLElement;
		caption: HTMLElement;
		board: HTMLElement;
		moves: HTMLOListElement;
	};

	constructor(containerEl: HTMLElement, private source: string, private host: BlockHost) {
		super(containerEl);
	}

	onload() {
		this.host.register(this);
		this.build();
		this.games = parsePgn(this.source).filter((g) => g.moves.length > 0);
		if (canSpeak()) this.player = new Player(this.playerOptions(), (cue, _i, state) => this.onPlayerChange(cue, state));
		if (this.games.length === 0) {
			this.showMessage("No moves found in this block.", true);
			this.updateControls();
			return;
		}
		this.ui.select.replaceChildren(
			...this.games.map((g, i) => createEl("option", { value: String(i), text: `${i + 1}. ${gameLabel(g.headers)}` })),
		);
		this.ui.select.toggleClass("pgn-speak-hidden", this.games.length < 2);
		this.selectGame(0);
	}

	onunload() {
		if (this.state === "playing") this.player?.pause();
		this.host.unregister(this);
		this.containerEl.empty();
	}

	// Obsidian keeps a hidden copy of the note for the other view mode; commands skip it.
	isShown(): boolean {
		return this.containerEl.isConnected && this.containerEl.isShown();
	}

	/** Pause if this block is speaking (another block started). */
	pause() {
		if (this.state === "playing") this.player?.pause();
	}

	act(action: BlockAction) {
		if (!this.player || this.cues.length === 0) return;
		this.host.activate(this);
		this.ensureLoaded();
		this.player[action]();
	}

	/** Voice, speed or "wait for me" changed: these apply from the next phrase. */
	updateOptions() {
		this.player?.setOptions(this.playerOptions());
	}

	settingsChanged() {
		this.updateOptions();
		if (this.game && this.currentScriptKey() !== this.scriptKey) {
			// Script changes take effect from the current move.
			const ply = this.player && this.loaded ? this.player.ply + (this.state === "waiting" ? 1 : 0) : this.startPly;
			const wasPlaying = this.state === "playing";
			this.rebuild(ply);
			if (wasPlaying) this.act("toggle");
		}
		this.applyReveal();
	}

	// ---------- Building the block ----------

	private build() {
		const el = this.containerEl;
		el.empty();
		el.addClass("pgn-speak-block");

		const head = el.createDiv({ cls: "pgn-speak-head" });
		const title = head.createDiv({ cls: "pgn-speak-title" });
		const select = head.createEl("select", { cls: "dropdown pgn-speak-hidden" });
		select.addEventListener("change", () => {
			this.host.activate(this);
			this.selectGame(Number(select.value));
		});

		const bar = el.createDiv({ cls: "pgn-speak-controls" });
		const button = (action: BlockAction, icon: string, label: string) => {
			const b = bar.createEl("button", { cls: "pgn-speak-button", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", () => this.act(action));
			return b;
		};
		const buttons: Record<BlockAction, HTMLButtonElement> = {
			restart: button("restart", "skip-back", "Start again"),
			previous: button("previous", "chevron-left", "Previous move"),
			toggle: button("toggle", "play", "Play"),
			next: button("next", "chevron-right", "Next move"),
			repeat: button("repeat", "rotate-ccw", "Repeat move"),
		};
		buttons.toggle.addClass("mod-cta");

		const toggle = (label: string, key: "board" | "moves") => {
			const b = bar.createEl("button", { text: label, cls: "pgn-speak-toggle" });
			b.addEventListener("click", () => {
				this.clicked[key] = !this.reveal()[key];
				this.applyReveal();
			});
			return b;
		};
		const boardToggle = toggle("Board", "board");
		const movesToggle = toggle("Moves", "moves");

		const position = el.createDiv({ cls: "pgn-speak-position" });
		const message = el.createDiv({ cls: "pgn-speak-message" });
		const caption = el.createDiv({ cls: "pgn-speak-caption", attr: { "aria-live": "polite" } });
		const view = el.createDiv({ cls: "pgn-speak-view" });
		const board = view.createDiv({ cls: "pgn-speak-board", attr: { role: "img", "aria-label": "Board" } });
		const moves = view.createEl("ol", { cls: "pgn-speak-moves" });
		moves.addEventListener("click", (e) => {
			const ply = (e.target as HTMLElement).closest<HTMLElement>("[data-ply]")?.dataset.ply;
			if (ply) this.seek(Number(ply));
		});

		this.ui = { title, select, message, buttons, boardToggle, movesToggle, position, caption, board, moves };
	}

	private selectGame(i: number) {
		this.game = replay(this.games[i]);
		this.ui.title.setText(gameLabel(this.game.headers));
		if (this.game.error) this.showMessage(`${this.game.error}. Reading the moves before it.`, true);
		else if (!this.player) this.showMessage("Obsidian can't speak text on this device. The board and move list still work.", true);
		else this.showMessage("");
		this.rebuild(0);
		this.renderMoves();
	}

	private rebuild(atPly: number) {
		if (!this.game) return;
		// Stop reading the old cues: the player only gets the new ones when the block is next used.
		this.pause();
		this.cues = buildScript(this.game, this.host.settings());
		this.scriptKey = this.currentScriptKey();
		this.loaded = false;
		this.startPly = atPly;
		this.state = atPly > 0 ? "paused" : "stopped";
		this.showPly(Math.max(0, atPly - 1));
		this.updateControls();
	}

	private ensureLoaded() {
		if (this.loaded || !this.player) return;
		this.loaded = true;
		this.player.load(this.cues);
		if (this.startPly > 0) this.player.seekPly(this.startPly);
	}

	/** Clicking a move: show the position before it, and play from it. */
	private seek(ply: number) {
		if (this.player && this.cues.length > 0) {
			this.host.activate(this);
			this.ensureLoaded();
			this.player.seekPly(ply);
		} else {
			this.showPly(ply);
		}
	}

	private currentScriptKey(): string {
		const s = this.host.settings();
		return JSON.stringify(SCRIPT_KEYS.map((k) => s[k]));
	}

	private playerOptions(): PlayerOptions {
		const s = this.host.settings();
		const voice = canSpeak() ? speechSynthesis.getVoices().find((v) => v.voiceURI === s.voiceURI) ?? null : null;
		return { voice, rate: s.rate, waitBetweenMoves: s.waitBetweenMoves };
	}

	// ---------- Showing where the player is ----------

	private onPlayerChange(cue: Cue | null, state: PlayerState) {
		this.state = state;
		if (state === "playing") this.host.activate(this);
		this.updateControls();
		if (!this.game) return;
		const ply = cue?.ply ?? 0;
		// Show the position once the move itself is being said (not on "Move 14").
		const said = cue && (cue.kind === "move" || cue.kind === "note" || cue.kind === "result");
		this.showPly(said ? ply : Math.max(0, ply - 1));
		const showMoves = this.reveal().moves;
		if (showMoves && cue && state === "playing") this.ui.caption.setText(cue.text);
		else if (!showMoves) this.ui.caption.setText("");
	}

	private updateControls() {
		const has = this.cues.length > 0 && this.player !== null;
		for (const b of Object.values(this.ui.buttons)) b.disabled = !has;
		const playing = this.state === "playing";
		const play = this.ui.buttons.toggle;
		setIcon(play, playing ? "pause" : "play");
		play.setAttribute("aria-label", playing ? "Pause" : this.state === "waiting" ? "Next move" : "Play");
	}

	private showPly(ply: number) {
		this.shownPly = ply;
		const game = this.game;
		if (!game) return;
		const p = game.plies[ply - 1];
		this.ui.position.setText(
			p ? `Move ${p.moveNumber} · ${p.color === "w" ? "White" : "Black"} · ${ply} of ${game.plies.length} half-moves` : "Start",
		);
		if (this.reveal().board) {
			renderBoard(this.ui.board, p ? p.fenAfter : game.startFen, this.host.settings().flipBoard, p ? [p.from, p.to] : []);
		}
		this.ui.moves.querySelectorAll(".is-current").forEach((s) => s.removeClass("is-current"));
		this.ui.moves.querySelector(`[data-ply="${ply}"]`)?.addClass("is-current");
	}

	private renderMoves() {
		const items: HTMLLIElement[] = [];
		for (const p of this.game?.plies ?? []) {
			if (p.color === "w" || items.length === 0) {
				const li = createEl("li");
				li.value = p.moveNumber;
				if (p.color === "b") li.append("… ");
				items.push(li);
			}
			const li = items[items.length - 1];
			if (li.childNodes.length > 0) li.append(" ");
			const span = li.createSpan({ text: p.san, cls: "pgn-speak-move", attr: { "data-ply": String(p.index) } });
			if (qualityOf(p)) span.addClass("is-flagged");
		}
		this.ui.moves.replaceChildren(...items);
		this.applyReveal();
	}

	private reveal(): { board: boolean; moves: boolean } {
		const s = this.host.settings();
		return { board: this.clicked.board ?? s.showBoard, moves: this.clicked.moves ?? s.showMoves };
	}

	private applyReveal() {
		const { board, moves } = this.reveal();
		const has = this.game !== null;
		this.ui.board.toggleClass("pgn-speak-hidden", !board || !has);
		this.ui.moves.toggleClass("pgn-speak-hidden", !moves || !has);
		this.ui.boardToggle.toggleClass("is-active", board);
		this.ui.boardToggle.setAttribute("aria-pressed", String(board));
		this.ui.movesToggle.toggleClass("is-active", moves);
		this.ui.movesToggle.setAttribute("aria-pressed", String(moves));
		if (!moves) this.ui.caption.setText("");
		this.showPly(this.shownPly);
	}

	private showMessage(text: string, error = false) {
		this.ui.message.setText(text);
		this.ui.message.toggleClass("pgn-speak-error", error);
		this.ui.message.toggleClass("pgn-speak-hidden", text === "");
	}
}

function gameLabel(h: Record<string, string>): string {
	const w = playerName(h.White) || "White";
	const b = playerName(h.Black) || "Black";
	const year = /^\d{4}/.exec(h.Date ?? "")?.[0];
	return `${w} – ${b}${year ? ` (${year})` : ""}`;
}
