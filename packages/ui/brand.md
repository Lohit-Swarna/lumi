# Brand: Lumi

**Name:** Lumi. **Wake phrase:** "Hey Lumi". **Tagline:** "Your meeting companion. Private by design."
Lumi is a small glowing orb with two eyes that lives on the edge of your screen, notices when a meeting
starts, asks before it joins, and takes notes, answers and translates for you.

Assets: `mascot.svg` (the orb, transparent), `app-icon.svg` (1024 px app icon; also `logo.svg`).
Colours come from `tokens.css` (violet `#a78bfa` primary, blue `#7aa2f7` secondary, charcoal surfaces).

## Mascot states (draw from the same shapes; 150-400 ms ease-out; respect reduced motion)
| State | Look |
|---|---|
| idle | slow "breathing" scale 1.00 -> 1.03 every 4 s; eyes blink every 4-7 s (eyes scaleY to 0.1 for 120 ms) |
| asking | small hop (translateY -6 px) twice, eyes widen, a speech bubble appears beside the orb |
| listening | 2 soft rings expand from the orb and fade (1.6 s loop); eyes steady |
| thinking | eyes look up-right, a light shimmer sweeps across the orb |
| speaking | eyes squint slightly (scaleY 0.8); the glow pulses with the voice level |
| paused | orb desaturated (grayscale 60 %), eyes closed as two short lines |
| error | eyes become two small horizontal lines, a red-tinted glow |

## Voice and copy
Warm, brief, first person, never cute for its own sake. "Hey, can I join in?" / "I'll take notes." /
"Paused until tomorrow." No emoji in the interface. Never claim Lumi is human; it always introduces
itself as an AI assistant in meetings.

## Not to say in marketing
No technology or model names (no "Ollama", "Whisper", "Qwen", "SearXNG", etc.) on the website or in the
app's marketing copy. Say what it does: "runs on your computer", "nothing leaves your device", "free and
open source". Technical details live in the docs and the in-app "About" licenses screen.
