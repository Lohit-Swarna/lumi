# Brand: Lumi

**Name:** Lumi. **Wake phrase:** "Hey Lumi". **Line:** "Notes from every call, written while you talk."
Lumi is a small round light with two eyes that lives on the edge of your screen, notices when a call
starts, asks before it joins, and writes down who decided what.

Assets: `mascot.svg` (the light, transparent), `app-icon.svg` (1024 px app icon; also `logo.svg`),
`fonts/` (Schibsted Grotesk, self-hosted). Colours and type come from `tokens.css`.

## The look, in one paragraph
Lumi should feel like a good paper notebook with a small lamp beside it, made by a person who uses it
every day. Warm paper in the light theme, warm charcoal in the evening (dark) theme. One typeface,
Schibsted Grotesk, doing all the work through size and weight. One accent, Lumi violet, kept for Lumi
itself and the one main action on a screen. A yellow highlighter marks what matters: decisions, the
words a search found, the line you are reading. Real screens of the app instead of abstract art.

## Rules
- **Type:** Schibsted Grotesk only (400 to 800). Headings 650 to 750 weight with slightly tight letter
  spacing (-0.02em at display sizes). No serif or italic accent words, no gradient text, no all-caps
  tracked "eyebrow" labels. Small labels are sentence case at 13 px, muted. Numbers use tabular figures.
- **Colour:** paper or charcoal background, ink text, one violet accent, highlighter yellow for marks,
  green, amber and red only for status. No glows, no blurred colour blobs, at most one gradient a page
  (and preferably none).
- **Shape:** corners 5, 8 or 12 px. Buttons are rectangles with 8 px corners, not pills. Hairline
  borders, soft paper shadows only on things that float (menus, dialogs, screenshots).
- **Illustration:** small hand-drawn marks made in SVG with a slightly uneven line: a highlighter
  swipe, an underline, a curved arrow pointing at a real part of the app with a short note beside it.
  Used sparingly, one or two per section at most.
- **Layout:** vary it. A wide screenshot, then text beside a smaller one, then a plain list. Avoid rows
  of identical cards and bento grids. Left-align long text; centre only short lines.
- **Motion:** 150 to 250 ms ease-out, things settle rather than bounce. Nothing loops on the page
  except Lumi's own breathing. Respect reduced motion.
- **Empty states:** say what will appear here and how to get it, in one or two lines, with one action.
  A small Lumi drawing is fine; no big illustrations.

## Mascot states (draw from the same shapes; 150-400 ms ease-out; respect reduced motion)
| State | Look |
|---|---|
| idle | slow "breathing" scale 1.00 -> 1.03 every 4 s; eyes blink every 4-7 s (eyes scaleY to 0.1 for 120 ms) |
| asking | small hop (translateY -6 px) twice, eyes widen, a speech bubble appears beside the light |
| listening | 2 thin rings expand from the light and fade (1.6 s loop); eyes steady |
| thinking | eyes look up-right |
| speaking | eyes squint slightly (scaleY 0.8) |
| paused | desaturated (grayscale 60 %), eyes closed as two short lines |
| error | eyes become two small horizontal lines, a red tint |

## Voice and copy
Warm, brief, first person, never cute for its own sake. "Hey, can I join in?" / "I'll take notes." /
"Paused until tomorrow." Be specific: "Sam books the venue by Friday" beats "capture action items".
Name real moments ("Tuesday's standup", "the 3 pm with Priya") rather than broad promises. No emoji in
the interface. Never claim Lumi is human; it always introduces itself as an AI assistant in meetings.

## Not to say in marketing
No technology or model names (no "Ollama", "Whisper", "Qwen", "SearXNG", etc.) on the website or in the
app's marketing copy. Say what it does: "runs on your computer", "nothing leaves your device", "free and
open source". Technical details live in the docs and the in-app "About" licenses screen.
