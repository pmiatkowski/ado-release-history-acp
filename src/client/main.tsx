import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { sessionInfo } from "../shared/contracts.ts";
import { api, message, post } from "./api.ts";
import { Workspace } from "./Workspace.tsx";
import "./style.css";

function Connect({ onConnect }: { onConnect: (org: string) => void }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const field = form.elements.namedItem("pat");
    if (field instanceof HTMLInputElement) field.value = "";
    setBusy(true); setError("");
    try {
      const { organization } = await api("/api/session", sessionInfo, post({ organization: data.get("organization"), pat: data.get("pat") }));
      if (!organization) throw new Error("The session could not be established. Please reconnect.");
      onConnect(organization);
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <div className="onboarding">
    <section className="panel connect" aria-labelledby="connect-heading"><div className="panel-top"><span className="eyebrow">01 / Connection</span>
      <span className="pill">Read only</span></div>
      <h2 id="connect-heading">Connect to Azure DevOps</h2><p className="intro">Use your organization and a read-only personal access token to get started.</p>
      <form onSubmit={connect} className="form-stack">
        <label>Organization<input name="organization" placeholder="Organization name or https://dev.azure.com/..." autoComplete="off" required disabled={busy} /></label>
        <label>Personal access token<input type="password" name="pat" autoComplete="off" placeholder="Enter your PAT" required disabled={busy} /></label>
        <p className="hint">Use Code (Read) and Work Items (Read). If project listing is denied, check Project and Team (Read).</p>
        {error && <div role="alert" className="notice error">{error}</div>}
        <div className="actions"><button className="primary" disabled={busy}>{busy ? "Connecting..." : "Connect organization"}</button></div>
      </form>
    </section>
    <aside className="guide"><span className="eyebrow">How to read this report</span><h2>From branch to story</h2>
      <ol><li><strong>Choose your branch</strong><p>Select the project, repository, and target branch.</p></li>
        <li><strong>Set the merge window</strong><p>Dates use PR completion time in UTC, including the full end date.</p></li>
        <li><strong>Trace the work</strong><p>See each work item once, with every matching PR. Filter the table or export it to CSV.</p></li></ol>
      <p className="privacy">Your token stays in local service memory and is cleared when you disconnect or the session expires.</p>
    </aside>
  </div>;
}
function App() {
  const [org, setOrg] = useState<string | null | undefined>(undefined), [error, setError] = useState("");
  useEffect(() => {
    const job = new AbortController();
    api("/api/session", sessionInfo, { signal: job.signal }).then((s) => { if (!job.signal.aborted) setOrg(s.organization); },
      (err: unknown) => { if (!job.signal.aborted) { setError(message(err)); setOrg(null); } });
    return () => job.abort();
  }, []);
  async function disconnect() {
    try { await api("/api/session", sessionInfo, { method: "DELETE" }); setOrg(null); setError(""); }
    catch (err) { setError(message(err)); }
  }
  return <><header className="topbar"><div className="shell bar-inner">
    <div className="brand"><img src="/mark.svg" alt="" width="34" height="34" /><span>Release History</span></div>
    <div className="connection"><span className={`dot ${org ? "live" : ""}`} />{org ?? "Local workspace"}
      {org && <button className="secondary small-btn" onClick={disconnect}>Disconnect</button>}</div>
  </div></header>
    <main className="shell"><div className="hero"><span className="eyebrow">Azure DevOps / Branch reporting</span>
      <h1>Merged User Stories Report</h1><p>Work items linked to pull requests completed into a selected branch during a selected period.</p></div>
      {error && <div role="alert" className="notice error">{error}</div>}
      {org === undefined ? <p role="status">Checking local session...</p> : org ? <Workspace key={org} org={org} /> :
        <Connect onConnect={(o) => { setError(""); setOrg(o); }} />}
    </main><footer className="shell">Merge history, not deployment history. Results depend on explicit work item links.</footer>
  </>;
}
createRoot(document.getElementById("root")!).render(<App />);
