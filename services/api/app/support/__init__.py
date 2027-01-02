"""Support: opt-in crash reports (``crash.py``) and the scrubbing they share (``redact.py``).

Nothing here sends anything over the network. A crash report is a small JSON file in
``<data dir>/crash-reports/``; the person reads it in the app and chooses whether to post it
(as a GitHub issue they submit themselves), copy it or delete it. See docs/support/crash-reports.md.
"""
