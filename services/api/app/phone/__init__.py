"""Phone reading: read past meetings from a phone's browser on the same network (interfaces.md, "Phone").

Off by default. When it is on, a second, separate listener serves a read-only phone page on the
computer's network address. The main API stays on 127.0.0.1. A phone pairs by scanning a QR code
whose link carries a one-time key in the URL fragment (never sent over the network); every request
and answer after that is sealed with ChaCha20-Poly1305 under a key only that phone and this computer
know, so someone else on the Wi-Fi sees only ciphertext. See ``docs/architecture/phone.md``.
"""
