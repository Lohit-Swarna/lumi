"""Sign a dedicated bot account in once, so the bot joins as that account instead of as a guest.

Usage (on a machine with a display, or inside the container with a VNC/X server):
    python -m app.tools.login google     # then sign in to the bot's Google account and close the window
    python -m app.tools.login teams

The browser profile is stored under MA_BROWSER_PROFILE_DIR/<platform> and reused by the bot.
Use a dedicated account for the bot, never a personal one.
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from ..config import get_settings

URLS = {"google": "https://accounts.google.com/", "teams": "https://teams.microsoft.com/"}


async def main(platform: str) -> None:
    from playwright.async_api import async_playwright

    settings = get_settings()
    profile = Path(settings.browser_profile_dir) / platform
    profile.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        kw = {"headless": False}
        if settings.browser_executable:
            kw["executable_path"] = settings.browser_executable
        ctx = await p.chromium.launch_persistent_context(str(profile), **kw)
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await page.goto(URLS[platform])
        print(f"Sign in to the bot's {platform} account in the opened window, then close it.")
        closed = asyncio.Event()
        ctx.on("close", lambda *_: closed.set())
        await closed.wait()
    print(f"Saved profile to {profile}")


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in URLS:
        print(__doc__)
        sys.exit(2)
    asyncio.run(main(sys.argv[1]))
