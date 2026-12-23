/**
 * Site-wide configuration.
 *
 * GITHUB_URL is a PLACEHOLDER until the repository is published. Every GitHub link on the site
 * (header, hero, install commands, docs links, footer) is derived from this one constant, so changing
 * it here updates the whole page.
 */
export const GITHUB_URL = "https://github.com/meetmind-ai/meetmind-ai";

/** Default address of a locally running MeetMind AI backend (see docs/architecture/interfaces.md). */
export const LOCAL_API_URL = "http://localhost:8000";

export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;
export const DOCS_URL = `${GITHUB_URL}/tree/main/docs`;
export const DESKTOP_DOCS_URL = `${GITHUB_URL}/tree/main/apps/desktop#readme`;
export const LIMITATIONS_URL = `${GITHUB_URL}#platform-limitations-please-read`;
export const THIRD_PARTY_URL = `${GITHUB_URL}/blob/main/docs/licensing/THIRD_PARTY_LICENSES.md`;
export const ISSUES_URL = `${GITHUB_URL}/issues`;

export const BOT_NAME = "Nova";
