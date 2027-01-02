"""Fill a data folder with a few realistic past meetings, for trying phone reading and for its screenshots.

    python -m tests.tools.phone_demo_data /tmp/lumi-phone-demo

Then start the engine on that folder (see tests/integration/phone-flow.mjs for the full command).
"""
from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.config import Settings
from app.db import Database

MEET = "https://meet.google.com/abc-defg-hij"


def seed(data_dir: Path) -> list[str]:
    settings = Settings(data_dir=data_dir)
    db = Database(settings.resolved_database_url)
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    ids = []

    def meeting(title, start, minutes, platform, people, summary, items, lines, **extra):
        m = db.create_meeting(url=MEET, platform=platform, bot_name="Lumi", title=title, status="ended",
                              participants=people, created_at=start, started_at=start,
                              ended_at=start + timedelta(minutes=minutes), summary=summary,
                              action_items=[{"id": f"a{i}", "text": t, "owner": o, "due": d, "done": done,
                                             "source": "lumi", "edited": False}
                                            for i, (t, o, d, done) in enumerate(items)], **extra)
        for offset, speaker, text, *tr in lines:
            db.add_segment(m.id, speaker=speaker, text=text, offset_s=offset, translation=tr[0] if tr else "",
                           language="hi" if tr else "en")
        ids.append(m.id)
        return m

    m = meeting(
        "Q1 launch plan", now - timedelta(hours=3), 46, "google_meet",
        ["Priya Raman", "Arjun Mehta", "Sam Okafor", "Lena Fischer"],
        {"title": "Q1 launch plan", "overview": "The team agreed to ship the public beta on February 14 with the "
         "Chrome extension as the default way in. Pricing stays free; the Windows installer must be signed before launch.",
         "key_points": ["Beta opens to the waitlist first, then everyone a week later.",
                        "Windows signing is the one blocker left for the installer.",
                        "Support questions go to a shared inbox during launch week."],
         "decisions": ["Public beta on February 14.", "The extension is the default way to use Lumi.",
                       "No paid plan in Q1."],
         "action_items": [], "open_questions": ["Do we need a status page for launch week?"],
         "topics": ["Launch", "Chrome extension", "Signing", "Support"]},
        [("Write the launch announcement and the FAQ", "Priya Raman", "Feb 7", False),
         ("Finish Windows code signing with SignPath", "Arjun Mehta", "Feb 10", False),
         ("Set up the shared support inbox", "Sam Okafor", "Feb 12", False),
         ("Book the launch-week stand-ups", "Lena Fischer", "", True)],
        [(4, "Priya Raman", "Okay, let's lock the launch date today."),
         (11, "Arjun Mehta", "February 14 works if signing lands the week before."),
         (19, "Sam Okafor", "I'd keep pricing out of it. Free for the whole quarter."),
         (27, "Priya Raman", "Agreed. And the extension is what we show first on the website."),
         (36, "Lena Fischer", "Then I'll book daily stand-ups for launch week."),
         (44, "Arjun Mehta", "Signing ka kaam main is hafte khatam kar dunga.",
          "I'll finish the signing work this week."),
         (52, "Priya Raman", "Great. Who writes the FAQ? I can take it, along with the announcement."),
         (63, "Sam Okafor", "I'll set up a shared inbox for support questions.")])
    db.add_interaction(m.id, question="When did we say the beta opens?", asked_by="Sam Okafor",
                       answer="On **February 14**, for the waitlist first and everyone a week later.")
    db.add_artifact(m.id, kind="doc", title="Launch checklist", status="ready",
                    content={"markdown": "## Before launch\n- Signed Windows installer\n- FAQ and announcement\n"
                             "- Shared support inbox\n\n## Launch day\n- Open the waitlist\n- Post in the community"})

    meeting(
        "Design critique: onboarding", now - timedelta(days=1, hours=2), 38, "teams",
        ["Lena Fischer", "Diego Alvarez", "Priya Raman"],
        {"title": "Design critique: onboarding", "overview": "First setup takes too long on slow connections. The "
         "team will start the model download during sign-in and show progress on the orb.",
         "key_points": ["Download starts during sign-in.", "The orb shows setup progress."],
         "decisions": ["Cut the welcome tour to two screens."], "action_items": [],
         "open_questions": []},
        [("Prototype the two-screen welcome", "Diego Alvarez", "Jan 8", False),
         ("Measure setup time on a slow connection", "Lena Fischer", "Jan 6", True)],
        [(3, "Lena Fischer", "The download is the slow part, not the screens."),
         (15, "Diego Alvarez", "Then let's start it while people sign in.")])

    meeting(
        "Northwind onboarding call", now - timedelta(days=3, hours=5), 29, "zoom",
        ["Maya Chen", "Priya Raman"],
        {"title": "Northwind onboarding call", "overview": "Northwind wants Lumi for 40 people. IT asked for the "
         "team server and a short security note.", "key_points": ["40 seats, mostly on Windows."],
         "decisions": [], "action_items": [], "open_questions": ["Do they need single sign-on?"]},
        [("Send the security note to Maya", "Priya Raman", "Jan 3", False)],
        [(5, "Maya Chen", "Our IT team will want to run the server themselves.")])

    meeting(
        "Weekly sync", now - timedelta(days=8), 31, "google_meet",
        ["Priya Raman", "Arjun Mehta", "Sam Okafor"],
        {"title": "Weekly sync", "overview": "Crash reports stay opt-in. The help page moves to the website.",
         "key_points": [], "decisions": ["Crash reports are opt-in."], "action_items": [], "open_questions": []},
        [], [(2, "Sam Okafor", "Quick one today.")])
    return ids


if __name__ == "__main__":
    out = seed(Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/lumi-phone-demo"))
    print(" ".join(out))
