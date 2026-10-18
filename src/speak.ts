// Obsidian on Android runs in a WebView, which may have no speech engine at all.
export function canSpeak(): boolean {
	return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}
