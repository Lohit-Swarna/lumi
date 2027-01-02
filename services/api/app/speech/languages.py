"""Language modes for Indian meetings: Hindi, Hinglish and Indian English, fully offline.

A meeting's spoken language (``meeting.language``, default from Settings > Language) is one of:

* ``""``: detect the language of each utterance (Whisper's own detection, any language).
* a single language code (``"hi"``, ``"en"``, ``"ta"``...): always transcribe in that language.
* ``"en-in"``: Indian English. Transcribed as English. Whisper sometimes takes Indian-accented English
  for Hindi, Urdu or Welsh; fixing the language avoids that.
* ``"hi-en"`` (or ``"ta-en"``, ``"bn-en"``... any Indian language paired with English): a mixed meeting,
  such as Hinglish. Each utterance is detected, but only between those two languages, so a Hindi
  sentence is never written as Urdu and an English one never as Welsh. Whisper writes Hindi speech in
  Urdu script surprisingly often; Hindi and Urdu are one spoken language, so Urdu counts as Hindi here.

The rest of this module reads text: which script it is written in, whether a Latin-letter sentence is
Hinglish, and which language a reply should use. A rough Devanagari-to-Latin spelling is used to match
names ("लूमी" is "lumi") and keywords; it is not meant for display.
"""
from __future__ import annotations

import re
import unicodedata

# Indian languages Whisper knows (ISO 639-1), with the script each is usually written in
INDIAN_LANGUAGES = {
    "hi": "Devanagari", "mr": "Devanagari", "ne": "Devanagari", "bn": "Bengali", "as": "Bengali",
    "ta": "Tamil", "te": "Telugu", "kn": "Kannada", "ml": "Malayalam", "gu": "Gujarati", "pa": "Gurmukhi",
    "ur": "Arabic", "sa": "Devanagari",
}
# Hindi and Urdu are one spoken language; Whisper often picks Urdu (and its script) for Hindi speech
SAME_SPOKEN = {"ur": "hi"}

_SCRIPT_RANGES = [  # (first, last, script)
    (0x0900, 0x097F, "Devanagari"), (0x0980, 0x09FF, "Bengali"), (0x0A00, 0x0A7F, "Gurmukhi"),
    (0x0A80, 0x0AFF, "Gujarati"), (0x0B80, 0x0BFF, "Tamil"), (0x0C00, 0x0C7F, "Telugu"),
    (0x0C80, 0x0CFF, "Kannada"), (0x0D00, 0x0D7F, "Malayalam"), (0x0600, 0x06FF, "Arabic"),
]
SCRIPT_LANGUAGE = {"Devanagari": "hi", "Bengali": "bn", "Gurmukhi": "pa", "Gujarati": "gu", "Tamil": "ta",
                   "Telugu": "te", "Kannada": "kn", "Malayalam": "ml", "Arabic": "ur"}

# the reply language for Hindi written in Latin letters (not an ISO code; see prompts.language_name)
HINGLISH = "hi-latn"


# ============================================================================ modes
def speech_plan(code: str | None) -> tuple[str | None, tuple[str, ...]]:
    """(language to force, languages to choose between) for a meeting's spoken-language setting.

    ``("hi", ())`` always Hindi; ``(None, ("hi", "en"))`` detect between the two; ``(None, ())`` any."""
    c = (code or "").strip().lower()
    if not c or c == "auto":
        return None, ()
    if c in ("en-in", "en_in"):
        return "en", ()
    parts = re.split(r"[-_+,]", c)
    if len(parts) == 2 and "en" in parts and all(p == "en" or p in INDIAN_LANGUAGES for p in parts) \
            and parts[0] != parts[1]:
        other = parts[0] if parts[1] == "en" else parts[1]
        return None, (SAME_SPOKEN.get(other, other), "en")
    return c.split("-")[0], ()


def is_mixed(code: str | None) -> bool:
    return bool(speech_plan(code)[1])


def is_indian(code: str | None) -> bool:
    """A Hindi / Indian-language / Indian-English meeting (used for the bilingual join notice)."""
    c = (code or "").strip().lower()
    if c in ("en-in", "en_in"):
        return True
    forced, candidates = speech_plan(c)
    return any(x in INDIAN_LANGUAGES for x in (forced, *candidates) if x)


def pick_language(probs: list[tuple[str, float]] | dict[str, float], candidates: tuple[str, ...]) -> str:
    """The most likely of ``candidates`` given Whisper's language probabilities. Urdu adds to Hindi."""
    items = probs.items() if isinstance(probs, dict) else probs
    score = {c: 0.0 for c in candidates}
    for lang, p in items:
        lang = SAME_SPOKEN.get(lang, lang) if SAME_SPOKEN.get(lang) in score else lang
        if lang in score:
            score[lang] += float(p)
    return max(candidates, key=lambda c: (score[c], -candidates.index(c)))


# ============================================================================ reading text
def script_of(text: str) -> str:
    """The main script of the letters in ``text``: "Latin", "Devanagari", "Tamil"... or "" without letters."""
    counts: dict[str, int] = {}
    for ch in text:
        if not ch.isalpha():
            continue
        o = ord(ch)
        script = next((s for a, b, s in _SCRIPT_RANGES if a <= o <= b), None)
        if script is None:
            script = "Latin" if o < 0x0250 else "Other"
        counts[script] = counts.get(script, 0) + 1
    return max(counts, key=counts.get) if counts else ""


# frequent Hindi words that English sentences don't use; ambiguous ones ("main", "the", "to", "par",
# "ho", "na", "hi") are left out on purpose
_HINGLISH_WORDS = {
    "hai", "hain", "haan", "kya", "kaise", "kaisa", "kaisi", "kab", "kahan", "kaun", "kaunsa", "kyun", "kyon",
    "nahi", "nahin", "mein", "hum", "humein", "hamein", "aap", "aapko", "tum", "tumhe", "karo", "karna", "karni",
    "karenge", "karega", "karegi", "kar", "kiya", "kiye", "batao", "bataiye", "bata", "tha", "thi", "ko", "se",
    "ka", "ki", "ke", "yeh", "ye", "woh", "wo", "bhi", "abhi", "kal", "aaj", "sab", "kuch", "accha", "acha",
    "achha", "theek", "thik", "chahiye", "hoga", "hogi", "honge", "raha", "rahi", "rahe", "wala", "wali", "wale",
    "matlab", "lekin", "aur", "toh", "mujhe", "usko", "unko", "iska", "uska", "kitna", "kitne", "kitni", "pata",
    "jaldi", "bolo", "boliye", "samjhao", "dekho", "suno", "yaar", "bhai", "sahi", "galat", "kaam", "baat",
    "tak", "liye", "waise", "phir", "fir", "agar", "jab", "tab", "apna", "apni", "apne", "hua", "hui", "hue",
}


def hinglish_score(text: str) -> float:
    """Share of Latin-letter words that are common Hindi words (0 for other scripts)."""
    words = re.findall(r"[a-z]+", text.lower())
    if not words:
        return 0.0
    return sum(w in _HINGLISH_WORDS for w in words) / len(words)


def is_hinglish(text: str) -> bool:
    """Hindi (or Hindi mixed with English) written in Latin letters: "Lumi, kal ka deadline kya hai?"."""
    if script_of(text) != "Latin":
        return False
    words = re.findall(r"[a-z]+", text.lower())
    hits = sum(w in _HINGLISH_WORDS for w in words)
    return hits >= 3 or (hits >= 2 and hits / max(1, len(words)) >= 0.2)


def reply_language(text: str, detected: str = "") -> str:
    """The language to reply in: the one the question was asked in, script included.

    Devanagari -> Hindi (or Marathi/Nepali when speech recognition said so), other Indian scripts -> that
    language, Hindi in Latin letters -> Hinglish, otherwise what speech recognition detected (or "")."""
    script = script_of(text)
    det = (detected or "").lower().split("-")[0]
    if script == "Devanagari":
        return det if det in ("mr", "ne", "sa") else "hi"
    if script in SCRIPT_LANGUAGE and script != "Arabic":
        return SCRIPT_LANGUAGE[script]
    if script == "Arabic" and det in ("ur", "hi"):
        return "ur" if det == "ur" else "hi"
    if script == "Latin" and is_hinglish(text):
        return HINGLISH
    if script == "Latin" and det in INDIAN_LANGUAGES:
        # speech recognition heard Hindi but wrote English (or translated): answer in English
        return "en"
    return det


# ============================================================================ rough romanization
_VOWELS = {"अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
           "ऋ": "ri", "ऍ": "e", "ऑ": "o"}
_MATRAS = {"ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri",
           "ॅ": "e", "ॉ": "o"}
_CONSONANTS = {"क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh",
               "ञ": "n", "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh",
               "न": "n", "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "ळ": "l",
               "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h"}
_NUKTA = {"क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f"}
_SIGNS = {"ं": "n", "ँ": "n", "ः": "h"}
VIRAMA, NUKTA_SIGN = "्", "़"


def romanize(text: str) -> str:
    """A rough Latin spelling of Devanagari, for matching only ("लूमी" -> "lumi", "सुनना बंद करो" ->
    "sunna band karo"). Hindi drops the inherent vowel at the end of a word and, between two voiced
    syllables, in the middle ("सुनना" is "sunna", not "sunana"). Other text passes through unchanged."""
    if not any(0x0900 <= ord(c) <= 0x097F for c in text):
        return text
    text = unicodedata.normalize("NFD", text)  # split precomposed nukta letters (क़ -> क + ़)
    return re.sub(r"[\u0900-\u0963\u0970-\u097F]+", lambda m: _romanize_word(m.group(0)), text) \
        .replace("।", ".").translate({0x0966 + d: str(d) for d in range(10)})


def _romanize_word(word: str) -> str:
    # units: [consonant, vowel, kind, coda] with kind "matra" | "inherent" | "none" (virama / word end)
    units: list[list[str]] = []
    chars = list(word)
    i = 0
    while i < len(chars):
        c = chars[i]
        if c in _CONSONANTS:
            nukta = i + 1 < len(chars) and chars[i + 1] == NUKTA_SIGN
            cons = _NUKTA.get(c, _CONSONANTS[c]) if nukta else _CONSONANTS[c]
            j = i + 2 if nukta else i + 1
            nxt = chars[j] if j < len(chars) else ""
            if nxt in _MATRAS:
                units.append([cons, _MATRAS[nxt], "matra", ""])
                j += 1
            elif nxt == VIRAMA:
                units.append([cons, "", "none", ""])
                j += 1
            else:
                units.append([cons, "a", "inherent", ""])
            i = j
            continue
        if c in _VOWELS:
            units.append(["", _VOWELS[c], "matra", ""])
        elif c in _SIGNS and units:
            units[-1][3] += _SIGNS[c]
        elif c in _SIGNS:
            units.append(["", "", "none", _SIGNS[c]])
        i += 1
    if units and units[-1][2] == "inherent" and not units[-1][3]:
        units[-1][1], units[-1][2] = "", "none"  # no vowel at the end of a word
    for k in range(1, len(units) - 1):
        u, prev, nxt = units[k], units[k - 1], units[k + 1]
        if u[2] == "inherent" and not u[3] and prev[1] and not prev[3] and nxt[0] and nxt[1]:
            u[1], u[2] = "", "none"
    return "".join(u[0] + u[1] + u[3] for u in units)


def notes_language(spoken: str | None, summary_setting: str | None = "") -> str:
    """The language for notes, minutes, docs and whiteboards. A mixed (Hinglish) or Indian-English meeting
    gets notes in English unless Settings chose a notes language; any other meeting keeps its spoken
    language first, as before."""
    s = (spoken or "").strip().lower()
    if is_mixed(s) or s in ("en-in", "en_in"):
        return summary_setting or "en"
    return s or summary_setting or ""


def speaks_hindi(code: str | None) -> bool:
    """A meeting set to Hindi or Hindi + English (for the Hindi line of the join notice)."""
    forced, candidates = speech_plan(code)
    return "hi" in (forced, *candidates)
