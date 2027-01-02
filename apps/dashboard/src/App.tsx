import { MotionConfig } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { AppShell } from "./components/layout/AppShell";
import { LogoMark } from "./components/Logo";
import { Toaster } from "./components/ui/toast";
import { TooltipProvider } from "./components/ui/tooltip";
import { CompanionProvider } from "./hooks/useCompanion";
import { MeetingsProvider } from "./hooks/useMeetings";
import { ToolApprovalsProvider } from "./hooks/useToolApprovals";
import { api, ApiError, getToken, isUnsupported, UNAUTHORIZED_EVENT } from "./lib/api";
import LoginPage from "./pages/Login";
import OverviewPage from "./pages/Overview";

const MeetingsPage = lazy(() => import("./pages/Meetings"));
const MeetingPage = lazy(() => import("./pages/Meeting"));
const AskPage = lazy(() => import("./pages/Ask"));
const SearchPage = lazy(() => import("./pages/Search"));
const TranscriptsPage = lazy(() => import("./pages/Transcripts"));
const SummariesPage = lazy(() => import("./pages/Summaries"));
const SearchesPage = lazy(() => import("./pages/Searches"));
const SourcesPage = lazy(() => import("./pages/Sources"));
const ActivityPage = lazy(() => import("./pages/Activity"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const HealthPage = lazy(() => import("./pages/Health"));
const HelpPage = lazy(() => import("./pages/Help"));
const PlaygroundPage = lazy(() => import("./pages/Playground"));
const NotFoundPage = lazy(() => import("./pages/NotFound"));

type AuthState = { phase: "checking" } | { phase: "login"; passwordLogin: boolean } | { phase: "ready" };

/** Decide whether the login page is needed: /api/auth/status, falling back to /api/config on older servers. */
async function checkAuth(): Promise<AuthState> {
  let required = false;
  let passwordLogin = false;
  try {
    const s = await api.authStatus();
    required = s.auth_required;
    passwordLogin = s.password_login;
  } catch (e) {
    if (isUnsupported(e)) {
      try {
        required = (await api.config()).auth;
      } catch (e2) {
        if (e2 instanceof ApiError && e2.status === 401) required = true;
      }
    }
  }
  if (!required) return { phase: "ready" };
  if (!getToken()) return { phase: "login", passwordLogin };
  try {
    await api.meetings();
    return { phase: "ready" };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { phase: "login", passwordLogin };
    return { phase: "ready" };
  }
}

function Splash() {
  return (
    <div className="flex h-full items-center justify-center" role="status" aria-label="Loading">
      <LogoMark className="size-9 animate-pulse-soft" />
    </div>
  );
}

function PageFallback() {
  return <div className="h-full" aria-busy="true" />;
}

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ phase: "checking" });
  const recheck = useCallback(() => void checkAuth().then(setAuth), []);

  useEffect(() => {
    recheck();
    // A 401 anywhere sends the user back to the login page; the status endpoint tells us if password login exists.
    const onUnauthorized = () => {
      setAuth((a) => (a.phase === "login" ? a : { phase: "login", passwordLogin: true }));
      void api.authStatus().then((s) => setAuth((a) => (a.phase === "login" ? { ...a, passwordLogin: s.password_login } : a))).catch(() => {});
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [recheck]);

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={300}>
        {auth.phase === "checking" ? (
          <Splash />
        ) : auth.phase === "login" ? (
          <LoginPage passwordLogin={auth.passwordLogin} onSignedIn={() => setAuth({ phase: "ready" })} />
        ) : (
          <MeetingsProvider enabled>
            <CompanionProvider>
            <ToolApprovalsProvider>
            <AppShell>
              <Suspense fallback={<PageFallback />}>
                <Routes>
                  <Route path="/" element={<OverviewPage />} />
                  <Route path="/meetings" element={<MeetingsPage />} />
                  <Route path="/meetings/:id" element={<MeetingPage />} />
                  <Route path="/meetings/:id/transcript" element={<TranscriptsPage />} />
                  <Route path="/transcripts" element={<TranscriptsPage />} />
                  <Route path="/transcripts/:id" element={<TranscriptsPage />} />
                  <Route path="/ask" element={<AskPage />} />
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/summaries" element={<SummariesPage />} />
                  <Route path="/summaries/:id" element={<SummariesPage />} />
                  <Route path="/searches" element={<SearchesPage />} />
                  <Route path="/sources" element={<SourcesPage />} />
                  <Route path="/activity" element={<ActivityPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/health" element={<HealthPage />} />
                  <Route path="/help" element={<HelpPage />} />
                  <Route path="/playground" element={<PlaygroundPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </AppShell>
            </ToolApprovalsProvider>
            </CompanionProvider>
          </MeetingsProvider>
        )}
        <Toaster />
      </TooltipProvider>
    </MotionConfig>
  );
}
