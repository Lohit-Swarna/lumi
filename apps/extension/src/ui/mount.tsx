import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { preloadTheme } from "./hooks";
import "./styles.css";

export function mount(node: ReactNode): void {
  void preloadTheme().finally(() => {
    createRoot(document.getElementById("root")!).render(<StrictMode>{node}</StrictMode>);
  });
}
