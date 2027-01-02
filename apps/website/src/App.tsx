import { domAnimation, LazyMotion } from "motion/react";
import type { ComponentType } from "react";
import { AccountDialogs } from "./components/AccountUI";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { AccountProvider } from "./lib/account/AccountProvider";
import { currentPage, type Page } from "./lib/page";
import { CodeSigningPage } from "./pages/CodeSigningPage";
import { DownloadPage } from "./pages/DownloadPage";
import { HelpPage } from "./pages/HelpPage";
import { HomePage } from "./pages/HomePage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { UseCasesPage } from "./pages/UseCasesPage";

const VIEWS: Record<Page, ComponentType> = {
  home: HomePage,
  "use-cases": UseCasesPage,
  privacy: PrivacyPage,
  download: DownloadPage,
  "code-signing": CodeSigningPage,
  help: HelpPage,
};

export function App({ page }: { page?: Page }) {
  const View = VIEWS[page ?? currentPage()];
  return (
    <AccountProvider>
      <LazyMotion features={domAnimation}>
        <Header />
        <main id="main" tabIndex={-1} className="outline-none">
          <View />
        </main>
        <Footer />
        <AccountDialogs />
      </LazyMotion>
    </AccountProvider>
  );
}
