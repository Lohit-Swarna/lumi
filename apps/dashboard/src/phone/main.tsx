import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "../index.css";
import { PhoneApp } from "./PhoneApp";

// MemoryRouter only gives shared components (Markdown's internal links) a router; the phone page routes by
// the URL fragment itself (PhoneApp.tsx).
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MemoryRouter>
      <PhoneApp />
    </MemoryRouter>
  </StrictMode>,
);
