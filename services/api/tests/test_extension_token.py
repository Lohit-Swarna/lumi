"""v4: the extension-scoped token (MA_EXTENSION_TOKEN) handed to the browser extension by the desktop app."""
from fastapi.testclient import TestClient

from app.main import create_app
from app.security import AuthManager, extension_scope_allows


def test_extension_scope_paths():
    allowed = [
        ("GET", "/api/health"), ("GET", "/api/config"), ("POST", "/api/extension/sessions"),
        ("GET", "/api/extension/sessions/m1/stream"), ("GET", "/api/ws"), ("POST", "/api/companion/detections"),
        ("GET", "/api/companion/detections"), ("POST", "/api/companion/detections/d1/respond"),
        ("GET", "/api/meetings/m1"), ("POST", "/api/meetings/m1/stop"), ("POST", "/api/meetings/m1/screen"),
        ("POST", "/api/meetings/m1/interactions/3/approve"), ("POST", "/api/meetings/m1/tool-approvals/ap_1"),
        ("GET", "/api/meetings/m1/tool-approvals"), ("GET", "/api/meetings/m1/recap-email"),
    ]
    denied = [
        ("GET", "/api/settings"), ("PUT", "/api/settings"), ("DELETE", "/api/data"), ("DELETE", "/api/meetings/m1"),
        ("GET", "/api/meetings"), ("PUT", "/api/account"), ("POST", "/api/account/delete-all-data"),
        ("GET", "/api/meetings/m1/export"), ("POST", "/api/models/pull"), ("DELETE", "/api/meetings/m1/memory"),
        ("GET", "/api/meetings/m1/../../settings"),
    ]
    for m, p in allowed:
        assert extension_scope_allows(m, p), (m, p)
    for m, p in denied:
        assert not extension_scope_allows(m, p), (m, p)


def test_extension_token_only_reaches_extension_endpoints(services):
    services.settings.api_token = "full-token"
    services.settings.extension_token = "ext-token"
    services.auth = AuthManager(services.settings)
    ext = {"Authorization": "Bearer ext-token"}
    full = {"Authorization": "Bearer full-token"}
    with TestClient(create_app(services=services)) as c:
        assert c.get("/api/settings", headers=ext).status_code == 401
        assert c.get("/api/settings", headers=full).status_code == 200
        assert c.get("/api/meetings", headers=ext).status_code == 401
        assert c.get("/api/companion/detections", headers=ext).status_code == 200
        assert c.get("/api/companion/detections", headers={"Authorization": "Bearer nope"}).status_code == 401
        # query-string token (WebSockets, downloads) works the same way
        assert c.get("/api/companion/detections?token=ext-token").status_code == 200
        with c.websocket_connect("/api/ws?token=ext-token") as ws:
            assert ws is not None
    # the extension token is never accepted when the caller gives no path (older call sites)
    assert not services.auth.check("ext-token")
    assert services.auth.check("full-token")


def test_extension_token_alone_changes_nothing(services):
    services.settings.extension_token = "ext-token"
    services.auth = AuthManager(services.settings)
    assert not services.auth.auth_required
    with TestClient(create_app(services=services)) as c:
        assert c.get("/api/settings").status_code == 200
