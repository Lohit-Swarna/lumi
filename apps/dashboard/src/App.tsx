import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { Activity, Github, KeyRound, LayoutGrid, Sparkles } from "lucide-react";
import { api, setToken, getToken } from "./lib/api";
import { Button, cx, inputCls } from "./components/ui";
import MeetingsPage from "./pages/Meetings";
import MeetingPage from "./pages/Meeting";
import PlaygroundPage from "./pages/Playground";
import SystemPage from "./pages/System";

function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <img src="/favicon.svg" alt="" className="size-8" />
      <div>
        <div className="text-[15px] font-semibold tracking-tight text-white">OpenMeet</div>
        <div className="text-[11px] text-zinc-400">Self-hosted meeting AI</div>
      </div>
    </div>
  );
}

const NAV = [
  { to: "/", label: "Meetings", icon: LayoutGrid, end: true },
  { to: "/playground", label: "Playground", icon: Sparkles },
  { to: "/system", label: "System", icon: Activity },
];

function TokenGate({ onDone }: { onDone: () => void }) {
  const [value, setValue] = useState(getToken());
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-sm">
      <form className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
        onSubmit={(e) => { e.preventDefault(); setToken(value.trim()); onDone(); }}>
        <div className="mb-4 flex items-center gap-2 font-semibold"><KeyRound className="size-5 text-indigo-600" /> API token required</div>
        <p className="mb-3 text-sm text-zinc-500">This server is protected. Enter the value of <code>MA_API_TOKEN</code>.</p>
        <input autoFocus className={inputCls} type="password" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button className="mt-4 w-full" type="submit">Continue</Button>
      </form>
    </div>
  );
}

export default function App() {
  const [needToken, setNeedToken] = useState(false);
  const [model, setModel] = useState("");
  useEffect(() => {
    const h = () => setNeedToken(true);
    window.addEventListener("openmeet:auth", h);
    api.config().then((c) => setModel(c.model)).catch(() => {});
    return () => window.removeEventListener("openmeet:auth", h);
  }, []);

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 flex-col justify-between bg-zinc-950 p-4 md:flex">
        <div className="space-y-8">
          <Logo />
          <nav className="space-y-1">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => cx(
                "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                isActive ? "bg-white/10 text-white" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200")}>
                <Icon className="size-4" /> {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="space-y-2 px-2 text-xs text-zinc-500">
          {model && <div>Model: <span className="text-zinc-300">{model}</span></div>}
          <div className="flex items-center gap-1.5"><Github className="size-3.5" /> Open source · Apache-2.0</div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 md:hidden">
          <span className="font-semibold">OpenMeet</span>
          <nav className="flex gap-3 text-sm">{NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end}>{n.label}</NavLink>)}</nav>
        </header>
        <main className="scroll-thin flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<MeetingsPage />} />
            <Route path="/meetings/:id" element={<MeetingPage />} />
            <Route path="/playground" element={<PlaygroundPage />} />
            <Route path="/system" element={<SystemPage />} />
          </Routes>
        </main>
      </div>
      {needToken && <TokenGate onDone={() => { setNeedToken(false); location.reload(); }} />}
    </div>
  );
}
