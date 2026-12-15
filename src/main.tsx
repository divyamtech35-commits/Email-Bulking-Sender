import { useState, useEffect, useCallback, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutDashboard,
  SquarePen,
  Layers,
  Users,
  FileSpreadsheet,
  PanelsTopLeft,
  CalendarClock,
  History,
  ChartNoAxesCombined,
  ShieldMinus,
  Settings as Gear,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Menu,
  X,
  ChevronRight,
  ChevronsUpDown,
  Search,
  Workflow,
  Building2,
} from "lucide-react";
import "@fontsource-variable/dm-sans";
import "./style.css";
import { preview, configured, account, api } from "./api";
import { blank, pages, type Page, type Workspace } from "./types";
import { Context, type Edit } from "./context";
import { Button, Modal } from "./ui";
const Dashboard = lazy(() =>
  import("./dashboard").then((m) => ({ default: m.Dashboard })),
);
const Importer = lazy(() =>
  import("./importer").then((m) => ({ default: m.Importer })),
);
const Composer = lazy(() =>
  import("./composer").then((m) => ({ default: m.Composer })),
);
const Records = lazy(() =>
  import("./pages").then((m) => ({ default: m.Records })),
);
const Settings = lazy(() =>
  import("./pages").then((m) => ({ default: m.Settings })),
);
const Reports = lazy(() =>
  import("./pages").then((m) => ({ default: m.Reports })),
);
const icons = [
  LayoutDashboard,
  SquarePen,
  Layers,
  Users,
  FileSpreadsheet,
  PanelsTopLeft,
  CalendarClock,
  History,
  ChartNoAxesCombined,
  ShieldMinus,
  Gear,
];
const slug = (s: string) => s.toLowerCase().replaceAll(" ", "-");
const route = (): Page =>
  pages.find((p) => slug(p) === location.hash.slice(1)) || "Dashboard";
function Logo() {
  return (
    <div className="brand">
      <img src="/mark.svg" alt="" />
      <span>MailFlow</span>
    </div>
  );
}
function Auth({ login }: { login: () => void }) {
  let query = new URLSearchParams(location.search),
    [mode, set] = useState(query.has("secret") ? "Reset password" : "Sign in"),
    [email, addr] = useState(""),
    [password, pw] = useState(""),
    [message, msg] = useState(""),
    [wait, busy] = useState(false);
  return (
    <main className="auth">
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          busy(true);
          try {
            if (mode === "Forgot password") {
              await account.createRecovery({
                email,
                url: location.origin + location.pathname,
              });
              msg("Check your inbox for the password reset link.");
            } else if (mode === "Reset password") {
              await account.updateRecovery({
                userId: query.get("userId")!,
                secret: query.get("secret")!,
                password,
              });
              history.replaceState({}, "", location.pathname);
              set("Sign in");
              msg("Password updated. Sign in to continue.");
            } else {
              await account.createEmailPasswordSession({ email, password });
              login();
            }
          } catch (e) {
            msg((e as Error).message);
          } finally {
            busy(false);
          }
        }}
      >
        <Logo />
        <h1>{mode}</h1>
        <p>Administrator workspace</p>
        {mode !== "Reset password" && (
          <label>
            Email address
            <input
              required
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => addr(e.target.value)}
            />
          </label>
        )}
        {mode !== "Forgot password" && (
          <label>
            Password
            <input
              required
              minLength={8}
              type="password"
              autoComplete={
                mode === "Reset password" ? "new-password" : "current-password"
              }
              value={password}
              onChange={(e) => pw(e.target.value)}
            />
          </label>
        )}
        <Button variant="primary" disabled={wait || !configured}>
          {mode}
        </Button>
        {mode !== "Reset password" && (
          <button
            type="button"
            className="textbtn"
            onClick={() => {
              set(mode === "Sign in" ? "Forgot password" : "Sign in");
              msg("");
            }}
          >
            {mode === "Sign in" ? "Forgot password?" : "Back to sign in"}
          </button>
        )}
        {!configured && (
          <small>
            Configure the Appwrite endpoint and project ID to sign in.
          </small>
        )}
        {message && <p role="status">{message}</p>}
      </form>
    </main>
  );
}
function App() {
  let [page, pageSet] = useState<Page>(route),
    [w, data] = useState<Workspace>(blank),
    [user, session] = useState(preview ? "Administrator" : ""),
    [loading, load] = useState(true),
    [failure, fail] = useState(""),
    [busy, work] = useState(false),
    [edit, draft] = useState<Edit>(),
    [seq, revision] = useState(0),
    [dark, theme] = useState(localStorage.getItem("mailflow-theme") === "dark"),
    [collapsed, collapse] = useState(false),
    [open, drawer] = useState(false),
    [dialog, modal] = useState(""),
    [q, search] = useState(""),
    [toast, notice] = useState("");
  const notify = useCallback((s: string) => notice(s), []);
  useEffect(() => {
    if (toast) {
      let t = setTimeout(() => notice(""), 6000);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const refresh = useCallback(async () => {
    data(await api("workspace"));
    fail("");
  }, []);
  async function initialize() {
    load(true);
    try {
      if (!preview) {
        if (!configured || new URLSearchParams(location.search).has("secret")) {
          session("");
          return;
        }
        let a;
        try {
          a = await account.get();
        } catch {
          session("");
          return;
        }
        session(a.name || a.email);
        let qs = new URLSearchParams(location.search);
        if (qs.has("code") && qs.has("state")) {
          let p = { code: qs.get("code"), state: qs.get("state") };
          history.replaceState(null, "", location.pathname + "#settings");
          pageSet("Settings");
          await api("callback", p);
        }
      }
      await refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      load(false);
    }
  }
  useEffect(() => {
    initialize();
    let fn = () => {
      pageSet(route());
      drawer(false);
    };
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    if (!user || preview) return;
    let t = setInterval(() => {
      if (!document.hidden) refresh().catch((e) => fail(e.message));
    }, 60000);
    return () => clearInterval(t);
  }, [user, refresh]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("mailflow-theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    let key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        modal("Search workspace");
      }
      if (e.key === "Escape") drawer(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const go = (p: Page) => {
    pageSet(p);
    location.hash = slug(p);
    drawer(false);
    modal("");
    if (p !== "Create Campaign") draft(undefined);
    window.scrollTo(0, 0);
  };
  const compose = (v?: Edit) => {
    draft(v);
    revision((x) => x + 1);
    go("Create Campaign");
  };
  async function run(op: string, p?: Record<string, any>) {
    work(true);
    try {
      let result = await api(op, p);
      await refresh();
      return result;
    } finally {
      work(false);
    }
  }
  if (!loading && !user) return <Auth login={initialize} />;
  const nav = (i: number) => {
    let p = pages[i],
      I = icons[i];
    return (
      <button
        key={p}
        className={"nav " + (page === p ? "active" : "")}
        title={p}
        aria-current={page === p ? "page" : undefined}
        onClick={() => (p === "Create Campaign" ? compose() : go(p))}
      >
        <I size={17} />
        <span>
          {p === "Reports and Analytics"
            ? "Reports & analytics"
            : p === "Import Excel"
              ? p
              : p.charAt(0) + p.slice(1).toLowerCase()}
        </span>
        {page === p && <i />}
      </button>
    );
  };
  return (
    <Context.Provider value={{ w, go, compose, notify, refresh, run, busy }}>
      <div
        className={
          "shell " + (collapsed ? "collapsed " : "") + (open ? "opened" : "")
        }
      >
        {open && (
          <button
            className="scrim"
            aria-label="Close navigation"
            onClick={() => drawer(false)}
          />
        )}
        <aside>
          <div className="brandrow">
            <Logo />
            <button
              aria-label="Collapse navigation"
              onClick={() => collapse(!collapsed)}
              className="collapse-control"
            >
              {collapsed ? (
                <PanelLeftOpen size={16} />
              ) : (
                <PanelLeftClose size={16} />
              )}
            </button>
          </div>
          <div className="workspace">
            <span className="workmark">
              <Building2 size={17} />
            </span>
            <div>
              <strong>Business workspace</strong>
              <small>Admin workspace</small>
            </div>
          </div>
          <nav>
            <small>WORKSPACE</small>
            {[0, 1, 2, 3, 4, 5].map(nav)}
            <small>MONITORING</small>
            {[6, 7, 8, 9].map(nav)}
            <small>PREFERENCES</small>
            {nav(10)}
            <button
              className="nav"
              title="Log out"
              onClick={() => modal("Log out")}
            >
              <LogOut size={17} />
              <span>Log out</span>
            </button>
          </nav>
          <button
            className="account"
            onClick={() => modal("Account")}
            title="Account"
          >
            <b>{(user || "Administrator").slice(0, 2).toUpperCase()}</b>
            <span>
              <strong>{user || "Administrator"}</strong>
              <small>Workspace admin</small>
            </span>
            <ChevronsUpDown size={14} />
          </button>
        </aside>
        <div className="body">
          <header>
            <div className="row">
              <button
                className="menu iconbtn"
                onClick={() => drawer(!open)}
                aria-label="Open navigation"
              >
                <Menu size={19} />
              </button>
              <Workflow size={15} className="muted" />
              <span className="crumb">Workspace</span>
              <ChevronRight size={13} className="muted" />
              <strong>{page}</strong>
            </div>
            <div className="row">
              <button
                className="topsearch"
                onClick={() => {
                  search("");
                  modal("Search workspace");
                }}
                aria-label="Search workspace"
              >
                <Search size={15} />
                <span>Search workspace</span>
                <kbd>Ctrl K</kbd>
              </button>
              <button
                className="iconbtn"
                title="Toggle theme"
                aria-label="Toggle theme"
                onClick={() => theme(!dark)}
              >
                {dark ? <Moon size={18} /> : <Sun size={18} />}
              </button>
            </div>
          </header>
          <main className="content" key={page}>
            <Suspense
              fallback={
                <div className="skeleton" role="status">
                  Loading pageâ€¦
                </div>
              }
            >
              {loading ? (
                <div className="skeleton" role="status">
                  Loading workspace…
                </div>
              ) : failure ? (
                <section className="card form">
                  <h2>Workspace unavailable</h2>
                  <p>{failure}</p>
                  <Button onClick={initialize}>Retry</Button>
                  <Button onClick={() => modal("Account")}>Account</Button>
                </section>
              ) : page === "Dashboard" ? (
                <Dashboard w={w} go={go} />
              ) : page === "Import Excel" ? (
                <Importer />
              ) : page === "Create Campaign" ? (
                <Composer initial={edit} key={seq} />
              ) : page === "Settings" ? (
                <Settings />
              ) : page === "Reports and Analytics" ? (
                <Reports />
              ) : (
                <Records key={page} page={page} />
              )}
            </Suspense>
          </main>
        </div>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button aria-label="Dismiss notification" onClick={() => notice("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {dialog && (
        <Modal title={dialog} close={() => modal("")}>
          {dialog === "Search workspace" ? (
            <>
              <label className="search">
                <Search size={16} />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => search(e.target.value)}
                  placeholder="Find a page or campaign"
                />
              </label>
              {pages
                .filter((p) => p.toLowerCase().includes(q.toLowerCase()))
                .map((p) => (
                  <button className="actionitem" key={p} onClick={() => go(p)}>
                    {p}
                    <ChevronRight size={14} />
                  </button>
                ))}
              {q &&
                w.campaigns
                  .filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))
                  .map((c) => (
                    <button
                      key={c.id}
                      className="actionitem"
                      onClick={() =>
                        c.status === "Draft" ? compose(c) : go("All Campaigns")
                      }
                    >
                      {c.name}
                    </button>
                  ))}
            </>
          ) : (
            <>
              <p>{user} · Workspace administrator</p>
              <Button
                onClick={async () => {
                  if (preview) {
                    modal("");
                    notify("Local preview has no signed-in session.");
                    return;
                  }
                  try {
                    await account.deleteSession({ sessionId: "current" });
                    session("");
                    data(blank);
                    modal("");
                  } catch (e) {
                    notify((e as Error).message);
                  }
                }}
              >
                <LogOut size={16} />
                Log out
              </Button>
            </>
          )}
        </Modal>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
