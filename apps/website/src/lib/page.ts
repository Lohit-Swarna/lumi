/** The site has six pages. Each page's HTML file says which it is and where the site's root is. */
export type Page = "home" | "use-cases" | "privacy" | "download" | "code-signing" | "help";

export const PAGES: { id: Page; label: string; path: string }[] = [
  { id: "home", label: "Home", path: "" },
  { id: "use-cases", label: "Use cases", path: "use-cases/" },
  { id: "privacy", label: "Privacy", path: "privacy/" },
  { id: "download", label: "Download", path: "download/" },
  { id: "code-signing", label: "Code signing policy", path: "code-signing/" },
  { id: "help", label: "Help", path: "help/" },
];

export function currentPage(): Page {
  if (typeof document === "undefined") return "home";
  const p = document.body?.dataset.page as Page | undefined;
  return p && PAGES.some((x) => x.id === p) ? p : "home";
}

/** Relative link to a page (and optional section) from wherever the visitor is now. */
export function link(to: Page, hash?: string): string {
  const root = (typeof document !== "undefined" && document.body?.dataset.root) || "./";
  // hosts that don't open a folder's index.html by themselves get the file name spelled out
  const explicit = typeof document !== "undefined" && document.body?.dataset.index === "file";
  const path = PAGES.find((x) => x.id === to)!.path;
  const file = explicit ? `${path}index.html` : path;
  return `${root}${file}${hash ? `#${hash}` : ""}` || "./";
}
