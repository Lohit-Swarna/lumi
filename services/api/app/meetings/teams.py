"""Microsoft Teams driver (browser automation of the Teams web client, joining as a guest named "Lumi").

Tenants can block anonymous join (outcome ``auth_required``). For the supported server-side route see
docs/integrations/official-routes.md. Selectors live in ``selectors/teams.json``.
"""
from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .browser import BrowserMeetingBot


class TeamsBot(BrowserMeetingBot):
    platform = "teams"
    selector_platform = "teams"

    def meeting_url(self) -> str:
        parsed = urlparse(self.url)
        if "teams.microsoft.com" in parsed.netloc and "/l/meetup-join/" in parsed.path:
            # skip the "open the desktop app" launcher and go straight to the web client
            query = dict(parse_qsl(parsed.query))
            query.setdefault("anon", "true")
            query.setdefault("launchAgent", "join_launcher")
            query.setdefault("type", "meetup-join")
            query.setdefault("directDl", "true")
            query.setdefault("msLaunch", "false")
            query.setdefault("enableMobilePage", "true")
            query.setdefault("suppressPrompt", "true")
            return urlunparse(parsed._replace(query=urlencode(query)))
        return self.url
