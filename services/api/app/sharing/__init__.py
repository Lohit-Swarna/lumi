"""Sharing meeting notes to Slack, Notion, Google Docs and task tools, only when the person chooses.

See docs/integrations/sharing.md."""
from .providers import PROVIDERS, ShareError
from .service import SharingService

__all__ = ["PROVIDERS", "ShareError", "SharingService"]
