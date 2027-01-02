"""Sealing for the phone channel: ChaCha20-Poly1305 (RFC 8439), 12-byte random nonce, JSON plaintext.

Wire form: ``base64url(nonce || ciphertext || tag)`` with no padding. The associated data names the
purpose and the pairing or device id (``lumi-phone/1|<purpose>|<id>``), so a sealed message can't be
replayed as another kind of message or for another phone. The phone page does the same with
@noble/ciphers (``apps/dashboard/src/phone/crypto.ts``), because a phone browser on plain http has no
WebCrypto.
"""
from __future__ import annotations

import base64
import json
import os
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

VERSION = "lumi-phone/1"
KEY_BYTES = 32
NONCE_BYTES = 12
MAX_SEALED = 8 * 1024 * 1024  # sealed text we accept from a phone (requests are tiny)


class SealError(ValueError):
    """The message could not be opened: wrong key, tampered, or not ours."""


def b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def b64d(text: str) -> bytes:
    if not isinstance(text, str):
        raise SealError("not text")
    try:
        return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (ValueError, TypeError) as e:
        raise SealError("not base64url") from e


def new_key() -> bytes:
    return os.urandom(KEY_BYTES)


def _aad(purpose: str, ident: str) -> bytes:
    return f"{VERSION}|{purpose}|{ident}".encode()


def seal(key: bytes, obj: Any, purpose: str, ident: str) -> str:
    nonce = os.urandom(NONCE_BYTES)
    body = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode()
    return b64e(nonce + ChaCha20Poly1305(key).encrypt(nonce, body, _aad(purpose, ident)))


def unseal(key: bytes, text: str, purpose: str, ident: str) -> Any:
    if not isinstance(text, str) or len(text) > MAX_SEALED:
        raise SealError("too large")
    raw = b64d(text)
    if len(raw) < NONCE_BYTES + 16:
        raise SealError("too short")
    try:
        body = ChaCha20Poly1305(key).decrypt(raw[:NONCE_BYTES], raw[NONCE_BYTES:], _aad(purpose, ident))
    except InvalidTag as e:
        raise SealError("cannot open") from e
    try:
        return json.loads(body)
    except ValueError as e:
        raise SealError("not JSON") from e
