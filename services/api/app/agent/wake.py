"""Decides whether an utterance is addressed to the assistant."""
from __future__ import annotations

import difflib
import re
from dataclasses import dataclass

_FILLERS = {"hey", "hi", "hello", "ok", "okay", "so", "um", "uh", "yo", "excuse", "me", "and", "please", "oh", "well"}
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
    return re.sub(r"[^\w']", "", word.lower())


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
                    not any(w[-1:] in ",.:;!?" for w in words[i:i + len(phrase) - 1]):  # "Lou, me and ..." is no name
                return len(phrase)
        return 0

    def detect(self, text: str) -> Address:
        words = text.strip().split()
        if not words:
            return Address(False)
        # name near the start, after optional fillers: "Hey Lumi, ..." / "Lumi what's ..."
        i = 0
        while i < len(words) and i < 3 and _norm(words[i]) in _FILLERS and not self._match_at(words, i):
            i += 1
        if i < len(words):
            lenient = i > 0 and _norm(words[i - 1]) in {"hey", "ok", "okay", "hi", "hello", "yo"}
            n = self._match_at(words, i, lenient)
            if n:
                rest_words = words[i + n:]
                rest = " ".join(rest_words).lstrip(",.:;!?- ").strip()
                direct = i > 0 or words[i + n - 1][-1:] in ",:!.?" or text.rstrip().endswith("?")
                # "Lumi is a nice name" talks *about* the name; "Lumi can you ..." talks *to* it
                if not direct and rest_words and _norm(rest_words[0]) in _AUX and not (
                        len(rest_words) > 1 and _norm(rest_words[1]) in {"you", "u"}):
                    return Address(False)
                return Address(True, rest, "name-first")
        # name at the end of a question: "..., what do you think Lumi?"
        tail = len(words) - 1
        n = self._match_at(words, tail) or (self._match_at(words, tail - 1) if tail >= 1 else 0)
        if n and text.rstrip().endswith("?"):
            start = tail if self._match_at(words, tail) else tail - 1
            rest = " ".join(words[:start]).rstrip(",.:;!?- ").strip()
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


def is_stop_request(text: str) -> bool:
    return bool(STOP_LISTENING.match((text or "").strip()))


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
