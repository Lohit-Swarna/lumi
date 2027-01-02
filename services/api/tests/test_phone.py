"""Phone reading (interfaces.md, "Phone"): off by default, QR pairing, sealed reads, removal, local-only."""
from __future__ import annotations

import os
import stat
import time

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.testclient import TestClient as StarletteClient

from app.main import create_app
from app.phone.crypto import SealError, b64d, b64e, new_key, seal, unseal
from app.phone.server import PhoneAccess, build_app, local_client, qr_rows
from app.phone.store import PhoneStore

from .fakes import factory

MEET = "https://meet.google.com/abc-defg-hij?pwd=secret"
HTTP = httpx.Client(trust_env=False, timeout=10)  # a local socket: never through a proxy from the environment


# ---------------------------------------------------------------- helpers
def seed(db):
    m = db.create_meeting(url=MEET, platform="google_meet", bot_name="Lumi", title="Weekly sync", status="ended",
                          participants=["Asha", "Ravi"],
                          summary={"title": "Launch plan review", "overview": "We agreed to ship the beta on Friday.",
                                   "key_points": ["Beta on Friday"], "decisions": ["Ship Friday"],
                                   "action_items": [], "open_questions": ["Who writes the notes?"]},
                          action_items=[{"id": "a1", "text": "Send the beta invite", "owner": "Asha", "due": "Thu",
                                         "done": False, "source": "lumi", "edited": False},
                                        {"id": "a2", "text": "Book the room", "owner": "Ravi", "due": "",
                                         "done": True, "source": "you", "edited": False}])
    db.add_segment(m.id, speaker="Asha", text="Let's ship the beta on Friday.", offset_s=12.0)
    db.add_segment(m.id, speaker="Ravi", text="Kal tak invite bhej denge.", offset_s=20.5, translation="We'll send the invite by tomorrow.")
    db.add_interaction(m.id, question="When is the beta?", answer="Friday, as Asha said.", asked_by="Ravi")
    db.add_artifact(m.id, kind="doc", title="Beta plan", status="ready", content={"markdown": "# Beta\n- Friday"})
    db.add_artifact(m.id, kind="doc", title="Still drafting", status="drafting", content={"markdown": "x"})
    return m


class Phone:
    """What the phone page does, in Python (apps/dashboard/src/phone/client.ts)."""

    def __init__(self, base: str):
        self.base = base
        self.device = ""
        self.key = b""

    def pair(self, link: str, name: str = "Android phone · Chrome") -> httpx.Response:
        frag = link.split("#p=", 1)[1]
        pid, k = frag.split(".", 1)
        key = b64d(k)
        r = HTTP.post(self.base + "/api/pair", json={"p": pid, "c": seal(key, {"name": name}, "pair", pid)})
        if r.status_code == 200:
            reply = unseal(key, r.json()["c"], "pair-reply", pid)
            self.device, self.key = reply["device"], b64d(reply["key"])
        return r

    def call(self, op: str, args: dict | None = None, ts: float | None = None) -> tuple[int, dict]:
        body = {"op": op, "args": args or {}, "ts": int((ts or time.time()) * 1000), "id": "r1"}
        r = HTTP.post(self.base + "/api/rpc", json={"d": self.device, "c": seal(self.key, body, "rpc", self.device)})
        if r.status_code != 200:
            return r.status_code, r.json()
        return 200, unseal(self.key, r.json()["c"], "rpc-reply", self.device)


@pytest.fixture
def dist(tmp_path):
    d = tmp_path / "dist"
    (d / "assets").mkdir(parents=True)
    (d / "phone.html").write_text("<!doctype html><title>Lumi</title><div id=root></div>")
    (d / "assets" / "phone-abc.js").write_text("console.log('phone')")
    (d / "assets" / "secret.json").write_text("{}")
    return d


@pytest.fixture
async def access(services, dist):
    a = PhoneAccess(services, dist, host="127.0.0.1", default_port=0)
    yield a
    await a.stop()


# ---------------------------------------------------------------- crypto
def test_seal_round_trip_and_binding():
    key = new_key()
    text = seal(key, {"hello": "नमस्ते"}, "rpc", "ph_1")
    assert unseal(key, text, "rpc", "ph_1") == {"hello": "नमस्ते"}
    assert "hello" not in text and "नमस्ते" not in text
    with pytest.raises(SealError):
        unseal(key, text, "rpc-reply", "ph_1")  # another purpose
    with pytest.raises(SealError):
        unseal(key, text, "rpc", "ph_2")  # another phone
    with pytest.raises(SealError):
        unseal(new_key(), text, "rpc", "ph_1")
    raw = bytearray(b64d(text))
    raw[-1] ^= 1
    with pytest.raises(SealError):
        unseal(key, b64e(bytes(raw)), "rpc", "ph_1")


def test_rfc8439_vector():
    """The same cipher as the phone page's @noble/ciphers chacha20poly1305 (RFC 8439 section 2.8.2)."""
    from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
    key = bytes(range(0x80, 0xa0))
    nonce = bytes.fromhex("070000004041424344454647")
    aad = bytes.fromhex("50515253c0c1c2c3c4c5c6c7")
    pt = (b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, "
          b"sunscreen would be it.")
    out = ChaCha20Poly1305(key).encrypt(nonce, pt, aad)
    assert out[-16:].hex() == "1ae10b594f09e26a7e902ecbd0600691"


# ---------------------------------------------------------------- store
def test_store_is_private_and_pairing_is_single_use(tmp_path):
    now = [1000.0]
    store = PhoneStore(tmp_path, clock=lambda: now[0])
    assert store.enabled is False  # off by default
    store.set_enabled(True)
    if os.name == "posix":
        assert stat.S_IMODE((tmp_path / "phone.json").stat().st_mode) == 0o600
    pid, key, _ = store.new_pairing(60)
    assert store.pairing_key(pid) == key
    assert store.use_pairing(pid) is True
    assert store.use_pairing(pid) is False
    pid2, _, _ = store.new_pairing(60)
    now[0] += 61
    assert store.pairing_key(pid2) is None
    dev, dkey = store.add_device("  Pixel\n8 ")
    assert dev.name == "Pixel 8" and store.device_key(dev.id) == dkey
    assert PhoneStore(tmp_path).device_key(dev.id) == dkey  # survives a restart
    assert store.remove_device(dev.id) and store.device_key(dev.id) is None
    store.set_enabled(False)
    assert store.pairing_key(pid2) is None


def test_only_the_newest_pairings_work(tmp_path):
    store = PhoneStore(tmp_path)
    codes = [store.new_pairing(60)[0] for _ in range(5)]
    assert [store.pairing_key(c) is not None for c in codes] == [False, False, True, True, True]


# ---------------------------------------------------------------- network guard
@pytest.mark.parametrize("host,ok", [
    ("192.168.1.20", True), ("10.0.0.5", True), ("172.16.3.4", True), ("127.0.0.1", True), ("::1", True),
    ("fe80::1%wlan0", True), ("fd12::1", True), ("100.101.102.103", True), ("::ffff:192.168.1.9", True),
    ("8.8.8.8", False), ("2001:4860:4860::8888", False), ("testclient", False), ("", False), (None, False),
])
def test_local_client(host, ok):
    assert local_client(host) is ok


def test_non_local_addresses_are_refused(access):
    client = StarletteClient(build_app(access))  # the test client's address is "testclient", not local
    for method, path in (("GET", "/"), ("POST", "/api/pair"), ("POST", "/api/rpc")):
        assert client.request(method, path).status_code == 403


def test_qr_rows():
    rows = qr_rows("http://192.168.1.20:8766/#p=abc.def")
    assert len(rows) == len(rows[0]) >= 21 and set("".join(rows)) <= {"0", "1"}


# ---------------------------------------------------------------- end to end over a real socket
async def test_pair_and_read(services, access):
    import asyncio
    m = seed(services.db)
    assert access.status()["enabled"] is False and not access.running
    with pytest.raises(ValueError):
        access.new_pairing()
    await access.set_enabled(True)
    assert access.running and access.status()["urls"] == [f"http://127.0.0.1:{access.store.port}/"]
    base = f"http://127.0.0.1:{access.store.port}"

    def run():  # the phone, blocking http
        page = HTTP.get(base + "/")
        assert page.status_code == 200 and "Lumi" in page.text
        assert "default-src 'self'" in page.headers["content-security-policy"]
        assert HTTP.get(base + "/assets/phone-abc.js").status_code == 200
        assert HTTP.get(base + "/assets/secret.json").status_code == 404
        assert HTTP.get(base + "/assets/..%2Fphone.html").status_code == 404
        assert HTTP.get(base + "/api/meetings").status_code == 404  # the main API is not here

        link = access.new_pairing()["url"]
        assert link.startswith(base + "/#p=")
        phone = Phone(base)
        r = phone.pair(link)
        assert r.status_code == 200 and phone.device.startswith("ph_")
        assert b"Weekly" not in r.content
        assert Phone(base).pair(link).status_code == 410  # the code works once

        code, res = phone.call("list")
        assert code == 200 and res["ok"]
        [card] = res["data"]["meetings"]
        assert card["title"] == "Launch plan review" and card["open_items"] == 1
        assert "url" not in card and "secret" not in str(res)

        code, res = phone.call("meeting", {"id": m.id})
        d = res["data"]
        assert d["summary"]["decisions"] == ["Ship Friday"]
        assert [a["text"] for a in d["action_items"]] == ["Send the beta invite", "Book the room"]
        assert d["segments"][1]["translation"] == "We'll send the invite by tomorrow."
        assert [a["title"] for a in d["artifacts"]] == ["Beta plan"]
        assert d["answers"][0]["answer"].startswith("Friday")
        assert "pwd=secret" not in str(res)

        code, res = phone.call("search", {"q": "invite"})
        assert res["ok"] and res["data"]["results"]

        code, res = phone.call("meeting", {"id": "nope"})
        assert res == {"ok": False, "id": "r1", "error": "Meeting not found"}
        code, res = phone.call("list", ts=time.time() - 3600)
        assert res["error"] == "clock"

        raw = HTTP.post(base + "/api/rpc", json={"d": phone.device, "c": seal(new_key(), {}, "rpc", phone.device)})
        assert raw.status_code == 401
        return phone

    phone = await asyncio.to_thread(run)
    assert access.status()["devices"][0]["name"] == "Android phone · Chrome"
    access.store.remove_device(phone.device)
    code, body = await asyncio.to_thread(phone.call, "list")
    assert code == 401 and body["error"] == "unpaired"

    await access.set_enabled(False)
    assert not access.running
    with pytest.raises(httpx.ConnectError):
        await asyncio.to_thread(httpx.get, base + "/")


async def test_wrong_guesses_are_rate_limited(access):
    import asyncio
    await access.set_enabled(True)
    base = f"http://127.0.0.1:{access.store.port}"

    def run():
        codes = [HTTP.post(base + "/api/rpc", json={"d": "ph_x", "c": "AAAA"}).status_code for _ in range(12)]
        return codes
    codes = await asyncio.to_thread(run)
    assert codes[:10] == [401] * 10 and codes[-1] == 429


async def test_taken_port_moves_and_is_kept(services, dist):
    import socket
    blocker = socket.socket()
    blocker.bind(("127.0.0.1", 0))
    blocker.listen(1)
    taken = blocker.getsockname()[1]
    a = PhoneAccess(services, dist, host="127.0.0.1", default_port=taken)
    try:
        await a.set_enabled(True)
        assert a.running and a.store.port != taken
        assert PhoneStore(services.settings.data_dir).port == a.store.port
    finally:
        await a.stop()
        blocker.close()


# ---------------------------------------------------------------- settings API on the main app
def test_settings_api(services, monkeypatch):
    services.settings.phone_host = "127.0.0.1"
    services.settings.phone_port = 0
    services.settings.phone_allow_server = True
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        s = c.get("/api/phone").json()
        assert s["enabled"] is False and s["available"] is True and s["devices"] == []
        assert c.post("/api/phone/pairings").status_code == 409
        s = c.put("/api/phone", json={"enabled": True}).json()
        assert s["enabled"] and s["running"]
        p = c.post("/api/phone/pairings").json()
        assert p["url"].startswith("http://127.0.0.1:") and "#p=" in p["url"] and p["qr"]
        dev, _ = app.state.phone.store.add_device("Phone")
        assert [d["id"] for d in c.get("/api/phone").json()["devices"]] == [dev.id]
        assert "key" not in str(c.get("/api/phone").json()["devices"])
        assert c.delete(f"/api/phone/devices/{dev.id}").json()["devices"] == []
        assert c.delete("/api/phone/devices/nope").status_code == 404
        assert c.put("/api/phone", json={"enabled": False}).json()["running"] is False


def test_not_offered_on_a_team_server(services):
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        s = c.get("/api/phone").json()
        assert s["available"] is False and "team server" in s["reason"]
        assert c.put("/api/phone", json={"enabled": True}).status_code == 409


def test_extension_token_cannot_reach_phone_settings(services):
    services.settings.api_token = "full"
    services.settings.extension_token = "ext"
    app = create_app(services=services, bot_factory=factory())
    with TestClient(app) as c:
        assert c.get("/api/phone", headers={"Authorization": "Bearer ext"}).status_code == 401
        assert c.get("/api/phone", headers={"Authorization": "Bearer full"}).status_code == 200
