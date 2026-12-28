"""The signed-in account (interfaces.md v4, "Accounts and sign-in").

The desktop app signs the person in (Google, GitHub, Microsoft or Claude) and keeps every refresh token in the
OS keychain; the engine only learns the identity and, for Google / Microsoft with calendar access, a
short-lived calendar access token (held in memory, never stored).

Other parts of the engine read the owner through ``services.account``:

- ``services.account.owner()`` -> ``(name, email)`` or ``None`` (nobody signed in);
- ``services.account.owner_name`` / ``services.account.owner_email`` -> ``str`` (empty when nobody);
- ``services.account.current()`` -> the account dict ``{provider, sub, email, name, picture}`` or ``None``.
"""
from .service import AccountService, reset_runtime_settings

__all__ = ["AccountService", "reset_runtime_settings"]
