"""Decides whether an utterance is addressed to the assistant."""
from __future__ import annotations

import difflib
import re
from dataclasses import dataclass

from ..speech.languages import romanize

_FILLERS = {"hey", "hi", "hello", "ok", "okay", "so", "um", "uh", "yo", "excuse", "me", "and", "please", "oh", "well",
            # Hindi / Hinglish openers ("Arey Lumi", "Suno Lumi", "Achha Lumi")
            "arey", "arre", "arrey", "achha", "accha", "acha", "achchha", "haan", "suno", "ji", "yaar", "bhai",
            "namaste", "sunie", "suniye"}
# spelled like English words in Latin letters, so only fillers when written in Devanagari ("अरे", "हाँ")
_DEVANAGARI_FILLERS = {"are", "han", "hello", "helo", "ok", "oke", "okay", "hai"}
# strong cues: right after these, a looser match of the name is safe
_CUES = {"hey", "ok", "okay", "hi", "hello", "yo", "arey", "arre", "arrey", "suno", "suniye", "sunie"}
# Hindi postpositions right after the name talk *about* it: "Lumi ne kaha", "Lumi ka jawab"
_HINDI_ABOUT = {"ne", "ka", "ki", "ke", "ko", "se", "wala", "wali", "wale"}
_END_PUNCT = ",:!.?।"
_AUX = {"is", "was", "are", "were", "has", "had", "have", "will", "would", "can", "could", "should", "does", "did",
        "do", "said", "says", "seems", "looks", "sounds", "might", "may", "isn't", "wasn't", "'s"}
_QUESTION_START = re.compile(
    r"^(what|who|whom|whose|when|where|why|how|which|is|are|was|were|do|does|did|can|could|would|will|should|shall|"
    r"tell|explain|search|find|look|give|show|translate|summari[sz]e|define|list|compare|check)\b", re.I)


# How speech recognition tends to write unusual assistant names. "lemme" ("let me") is deliberately
# not here: "Lemme check" would be taken as talking to the assistant.
KNOWN_MISHEARINGS: dict[str, list[str]] = {
    "lumi": ["loomi", "loomie", "loomy", "lumie", "lumy", "lumee", "lummy", "lummi", "luumi", "luemi",
             "lu me", "lou me", "loo me", "lu mi", "halloumi"],
    "nova": ["nover", "nova"],
}


def _norm(word: str) -> str:
    # Devanagari first becomes rough Latin letters (its vowel signs aren't \w): "लूमी" -> "lumi"
    return re.sub(r"[^\w']", "", romanize(word).lower())


def _has_devanagari(word: str) -> bool:
    return any("\u0900" <= c <= "\u097F" for c in word)


def _is_filler(word: str) -> bool:
    n = _norm(word)
    return n in _FILLERS or (_has_devanagari(word) and n in _DEVANAGARI_FILLERS)


def _is_cue(word: str) -> bool:
    n = _norm(word)
    return n in _CUES or (_has_devanagari(word) and n in {"are", "hello", "helo"})


@dataclass
class Address:
    addressed: bool
    request: str = ""
    reason: str = ""


class AddressDetector:
    def __init__(self, name: str, aliases: list[str] | None = None, fuzzy: float = 0.8):
        self.name = name
        all_names = [name, *(aliases or []), *KNOWN_MISHEARINGS.get(_norm(name), [])]
        self.names = {_norm(n) for n in all_names if n and " " not in n.strip()}
        # fuzzy matching only against the real name (and given aliases): fuzzy variants of the
        # mishearings would catch ordinary words ("gloomy" ~ "loomy")
        self.fuzzy_names = {_norm(n) for n in [name, *(aliases or [])] if n and " " not in n.strip()}
        # multi-word bot names ("Meeting Bot") and split mishearings ("lou me") are matched as a phrase
        self.phrases = [[_norm(w) for w in n.split()] for n in all_names if n]
        self.fuzzy = fuzzy

    def _is_name(self, token: str, lenient: bool = False) -> bool:
        t = _norm(token)
        if not t:
            return False
        if t in self.names or t.rstrip("s'") in self.names:
            return True
        # speech recognition often bends unusual names ("Lumi" -> "Lumy"); right after
        # "hey"/"ok" a looser match is safe because that phrase is already a strong cue
        threshold = 0.6 if lenient else self.fuzzy
        return any(len(n) >= 4 and len(t) >= 3 and difflib.SequenceMatcher(None, t, n).ratio() >= threshold
                   for n in self.fuzzy_names)

    def _match_at(self, words: list[str], i: int, lenient: bool = False) -> int:
        """Length of a name match starting at words[i], or 0."""
        if i < 0 or i >= len(words):
            return 0
        for phrase in self.phrases:
            if len(phrase) == 1:
                if self._is_name(words[i], lenient):
                    return 1
            elif [_norm(w) for w in words[i:i + len(phrase)]] == phrase and \
                    not any(w[-1:] in ",.:;!?।" for w in words[i:i + len(phrase) - 1]):  # "Lou, me and ..." is no name
                return len(phrase)
        return 0

    def detect(self, text: str) -> Address:
        words = text.strip().split()
        if not words:
            return Address(False)
        # name near the start, after optional fillers: "Hey Lumi, ..." / "Lumi what's ..."
        i = 0
        while i < len(words) and i < 3 and _is_filler(words[i]) and not self._match_at(words, i):
            i += 1
        if i < len(words):
            lenient = i > 0 and _is_cue(words[i - 1])
            n = self._match_at(words, i, lenient)
            if n:
                rest_words = words[i + n:]
                rest = " ".join(rest_words).lstrip(",.:;!?।- ").strip()
                direct = i > 0 or words[i + n - 1][-1:] in _END_PUNCT or text.rstrip().endswith("?")
                # "Lumi is a nice name" talks *about* the name; "Lumi can you ..." talks *to* it
                if not direct and rest_words and _norm(rest_words[0]) in _AUX and not (
                        len(rest_words) > 1 and _norm(rest_words[1]) in {"you", "u"}):
                    return Address(False)
                # "Lumi ne kaha tha..." / "लूमी का जवाब" talks about Lumi, in Hindi
                if not (i > 0 or words[i + n - 1][-1:] in _END_PUNCT) and rest_words and \
                        _norm(rest_words[0]) in _HINDI_ABOUT:
                    return Address(False)
                return Address(True, rest, "name-first")
        # name at the end of a question: "..., what do you think Lumi?"
        tail = len(words) - 1
        n = self._match_at(words, tail) or (self._match_at(words, tail - 1) if tail >= 1 else 0)
        if n and text.rstrip().endswith("?"):
            start = tail if self._match_at(words, tail) else tail - 1
            rest = " ".join(words[:start]).rstrip(",.:;!?।- ").strip()
            return Address(True, rest + "?", "name-last")
        return Address(False)


# "Lumi, stop listening" / "stop recording" (v4): anyone in the call may ask; Lumi stops at once
STOP_LISTENING = re.compile(
    r"^\W*(?:(?:ok(?:ay)?|please|now|hey)[\s,]+)*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?"
    r"(?:stop|quit|end|cease)\s+(?:the\s+)?(?:listening|recording|transcribing|transcription|taking notes|note[- ]taking)"
    r"(?:\s+(?:now|please|to (?:us|this|the (?:call|meeting))))*\W*$", re.I)

# "Lumi, what's on the screen?" / "describe the screen" (v4 screen descriptions)
SCREEN_REQUEST = re.compile(
    r"\b(?:what'?s|what is|whats)\s+(?:on|in)\s+(?:the\s+|this\s+|my\s+|our\s+|his\s+|her\s+|their\s+)?"
    r"(?:shared\s+)?(?:screen|slide)s?\b"
    r"|\b(?:describe|read(?: out)?|summari[sz]e|explain)\s+(?:the\s+|this\s+|my\s+|our\s+)?(?:shared\s+)?"
    r"(?:screen|slide|presentation)s?\b"
    r"|\bwhat (?:am i|are we|is \w+|are they) (?:sharing|presenting|showing)\b"
    r"|\b(?:look at|see) (?:the|my|our) (?:shared )?screen\b", re.I)


# the same in Hindi / Hinglish, matched on the rough Latin spelling so Devanagari works too:
# "sunna band karo", "सुनना बंद करो", "recording stop kar do", "notes lena band karo", "ab mat suno"
_HINDI_STOP = re.compile(
    r"^\W*(?:(?:please|plz|ab|abhi|ji|bhai|yaar|aap|tum|apna|apni)[\s,]+)*"
    r"(?:(?:sunna|sunana|suna|listening|recording|rikording|record|transcription|transkripshan|notes?|nots|likhna)"
    r"(?:\s+(?:lena|likhna|banana|karna))?\s+(?:ab\s+|abhi\s+)?(?:band|bandh|stop)\s+"
    r"(?:karo|kar\s+do|kardo|karein|karen|kijiye|kijie|kar\s+dijiye|kar\s+dijie|kar\s+dena|ho\s+jao)"
    r"|(?:mat|na)\s+suno|(?:sunna|recording|rikording|record|notes?|nots)\s+(?:mat|nahi|nahin)\s+(?:karo|karna|lo|lena))"
    r"(?:[\s,]+(?:please|plz|ji|abhi|ab|yaar))*\W*$", re.I)


def is_stop_request(text: str) -> bool:
    t = (text or "").strip()
    return bool(STOP_LISTENING.match(t) or _HINDI_STOP.match(romanize(t).lower()))


def is_screen_request(text: str) -> bool:
    return bool(SCREEN_REQUEST.search(text or ""))


def looks_like_question(text: str) -> bool:
    t = text.strip()
    return t.endswith("?") or bool(_QUESTION_START.match(t))


@dataclass
class ChatCommand:
    command: str  # ask | summary (the recap) | translate | help | search | doc | board | stop | screen
    argument: str = ""


def parse_chat_command(text: str, name: str) -> ChatCommand | None:
    t = text.strip()
    m = re.match(r"^/(\w+)\s*(.*)$", t, re.S)
    if m:
        cmd = m.group(1).lower()
        aliases = {"q": "ask", "s": "search", "sum": "summary", "recap": "summary", "tr": "translate",
                   "whiteboard": "board", "wb": "board", "document": "doc", "stoplistening": "stop",
                   "screenshot": "screen"}
        cmd = aliases.get(cmd, cmd)
        if cmd in {"ask", "summary", "translate", "help", "search", "doc", "board", "stop", "screen"}:
            return ChatCommand(cmd, m.group(2).strip())
        return None
    m = re.match(rf"^@?{re.escape(name)}\b[\s,:]*(.*)$", t, re.I | re.S)
    if m:
        return ChatCommand("ask", m.group(1).strip())
    return None
