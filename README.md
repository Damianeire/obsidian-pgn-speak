# PGN Speak

An Obsidian plugin that reads chess games aloud, move by move, for blindfold practice. Put a game in a `pgn` code block and the block becomes a small player.

It is the Obsidian version of the [PGN Speak](https://pgn.damianevans.net) web page ([source](https://github.com/Damianeire/pgn-speak)) and shares its code for reading PGN and wording moves. Everything runs on your device. Speech comes from your system's own voices, and nothing is uploaded.

## Usage

````
```pgn
[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Date "1858.??.??"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 ...
```
````

`pgn-speak` blocks work too, in case another plugin already shows `pgn` blocks.

Each block has:
- buttons to start again, go to the previous move, play or pause, go to the next move, and repeat the move
- a Board button and a Moves button to check your visualisation. Both are hidden by default; the settings can show them in every block
- a list to pick a game when the block holds more than one

Clicking a move in the move list goes to that move. Only one block speaks at a time.

Commands (give them hotkeys in Settings → Hotkeys): Play or pause, Next move, Previous move, Repeat move, Start the game again. They act on the block you used last, or the first one in the open note.

## Settings

The same as the web page: pause between moves and after the move number, speaking speed, voice, "wait for me after each move", how pawn moves and square letters are said, whether to say the players, move numbers and colours, whether to point out blunders, mistakes and inaccuracies (from ?, ??, ?! or Lichess "Blunder." comments), how many moves of the better line to read (0–3), and whether the board and move list are shown by default.

## Mobile

Obsidian on iPhone and iPad uses the system speech engine. On Android, Obsidian runs inside Android System WebView, which doesn't support the Web Speech API's speech synthesis. There the block says Obsidian can't speak text on this device, and the board and move list still work.

## Development

The shared code in `src/core/` and `src/shared/`, and `tests/core.test.ts`, are copies from the pgn-speak repo. Change them there, then copy them across. The one exception is `src/shared/player.ts`, which is kept separately: the plugin uses browser speech only, while the web app's player uses Kokoro voices. Edit it here, and neither script touches it.

```bash
npm run sync-core     # copy from ../pgn-speak (all shared files except player.ts)
npm run check-core    # fail if any of those copies differ
```

```bash
npm install
npm test
npm run build
npm run lint
node scripts/install-plugin.mjs "/path/to/vault"
```

## Licence

MIT. main.js includes [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) and Cburnett's chess pieces from Wikimedia Commons (used under their BSD-3-Clause option). Both notices are in main.js and in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
