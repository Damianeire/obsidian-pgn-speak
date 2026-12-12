// Copy PGN Speak's shared code from the web app's repo, so both read games the same way.
//   node scripts/sync-core.mjs [path to pgn-speak]          copy the files in
//   node scripts/sync-core.mjs --check [path to pgn-speak]  only report files that differ
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Source in pgn-speak → copy here. The core has no DOM; board only needs document.
// src/shared/player.ts is not synced: it is a deliberate fork. The plugin speaks with the
// browser's speechSynthesis only, while the web app's player uses the Kokoro Speaker
// interface and imports ./speakers.ts, which the plugin does not have. Copying it in
// would break the build, so change the plugin's player.ts here directly.
const FILES = [
	["src/core/pgn.ts", "src/core/pgn.ts"],
	["src/core/game.ts", "src/core/game.ts"],
	["src/core/speech.ts", "src/core/speech.ts"],
	["src/core/script.ts", "src/core/script.ts"],
	["src/web/board.ts", "src/shared/board.ts"],
	["src/web/pieces.ts", "src/shared/pieces.ts"],
	["src/web/samples.ts", "src/shared/samples.ts"],
	["tests/core.test.ts", "tests/core.test.ts"],
];

const args = process.argv.slice(2);
const check = args.includes("--check");
const repo = args.find((a) => a !== "--check") ?? "../pgn-speak";
if (!existsSync(join(repo, "src/core/pgn.ts"))) {
	console.error(`Can't find PGN Speak at ${repo}. Pass its folder: node scripts/sync-core.mjs <path>`);
	process.exit(1);
}

let differ = 0;
for (const [from, to] of FILES) {
	const src = join(repo, from);
	const same = existsSync(to) && readFileSync(src, "utf8") === readFileSync(to, "utf8");
	if (same) continue;
	differ++;
	if (check) console.log(`differs: ${to} (from ${from})`);
	else {
		copyFileSync(src, to);
		console.log(`copied ${from} → ${to}`);
	}
}
if (check && differ > 0) process.exit(1);
console.log(differ === 0 ? "Up to date with PGN Speak." : check ? "" : `${differ} file(s) updated.`);
