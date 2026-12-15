import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { IconCamera, IconDownload, IconExternal, IconList, IconRecord, IconTrash, LogoMark, ScoreRing } from "./icons";

interface Finding { sev: string; title: string; detail: string; where: string; }
interface Recent { method: string; url: string; }
interface PopupState { attached: boolean; count: number; findings: Finding[]; hasDesign: boolean }

const SEV = ["critical", "high", "medium", "low", "info"];
const sevColor: Record<string, string> = { critical: "var(--crit)", high: "var(--high)", medium: "var(--med)", low: "var(--low)", info: "var(--info)" };
const sevWeight: Record<string, number> = { critical: 25, high: 15, medium: 8, low: 3, info: 0 };
const DASH = ((chrome.runtime.getManifest() as { recon_dashboard?: string }).recon_dashboard || "http://localhost:4173").replace(/\/$/, "");
function send<T>(cmd: string, tabId: number | null, extra: object = {}): Promise<T | null> {
  return chrome.runtime.sendMessage({ cmd, tabId, ...extra }).catch(() => null);
}
function hostOf(u: string) { try { return new URL(u).host; } catch { return u; } }
function pathOf(u: string) {
  if (u.startsWith("data:")) return u.slice(0, u.indexOf(",") + 1) + "…";
  try { const x = new URL(u); const p = x.pathname + x.search; return p.length > 120 ? p.slice(0, 120) + "…" : p; } catch { return u.slice(0, 120); }
}

function App() {
  const [tabId, setTabId] = useState<number | null>(null);
  const [host, setHost] = useState("");
  const [state, setState] = useState<PopupState | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true); // until first popup-state resolves
  const [shotBusy, setShotBusy] = useState(false);
  const [shotDone, setShotDone] = useState(false);

  const refresh = useCallback(async (tid: number | null = tabId) => {
    if (tid == null) return;
    const s = await send<{ ok: boolean } & PopupState>("popup-state", tid);
    if (s?.ok) setState({ attached: s.attached, count: s.count, findings: s.findings, hasDesign: s.hasDesign });
    const r = await send<{ ok: boolean; recent: Recent[] }>("popup-recent", tid);
    if (r?.ok) setRecent(r.recent);
    setLoading(false);
  }, [tabId]);

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      if (tab?.id == null) return;
      setTabId(tab.id); setHost(hostOf(tab.url || ""));
      // auto-start capture the moment the popup opens on a real site
      if (/^https?:\/\//.test(tab.url || "")) await send("popup-start", tab.id);
      refresh(tab.id);
    });
  }, []);
  useEffect(() => { const t = setInterval(() => refresh(), 2000); return () => clearInterval(t); }, [refresh]);

  const on = !!state?.attached;
  const findings = state?.findings || [];
  const score = Math.max(0, 100 - findings.reduce((a, f) => a + (sevWeight[f.sev] || 0), 0));
  const scoreColor = score >= 90 ? "var(--ok)" : score >= 60 ? "var(--high)" : "var(--crit)";
  const counts = SEV.map(s => [s, findings.filter(f => f.sev === s).length] as const).filter(([, n]) => n > 0);

  const [err, setErr] = useState("");
  const toggle = async () => {
    setBusy(true); setErr("");
    const res = await send<{ ok: boolean; error?: string }>(on ? "popup-stop" : "popup-start", tabId);
    if (res && !res.ok && res.error) setErr(res.error);
    await refresh(); setBusy(false);
  };
  const clear = async () => { await send("popup-clear", tabId); refresh(); };
  const shot = async () => {
    setShotBusy(true);
    await send("popup-shot", tabId);
    setShotBusy(false); setShotDone(true); setTimeout(() => setShotDone(false), 1200);
  };
  const [exOpen, setExOpen] = useState(false);
  const exportMd = async () => {
    setExOpen(false);
    const res = await send<{ ok: boolean; markdown: string }>("popup-report", tabId);
    if (!res?.ok) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([res.markdown], { type: "text/markdown" }));
    a.download = "RECON.md"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setDone(true); setTimeout(() => setDone(false), 1200);
  };
  const designMd = () => {
    setExOpen(false);
    send("popup-open", tabId, { path: "/api/design" });
  };

  return (
    <div style={{ width: 440, maxWidth: 440, overflow: "hidden" }}>
      {/* header */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 16px", background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
        <LogoMark size={20} />
        <span style={{ fontWeight: 600, fontSize: 14 }}>Recon <span style={{ color: "var(--acc)" }}>MD</span></span>
        <span className="mono" style={{ color: "var(--ink-3)" }}>v{chrome.runtime.getManifest().version}</span>
        <span style={{ flex: 1 }} />
        <span className="mono" style={{ display: "inline-flex", alignItems: "center", gap: 6, color: on ? "var(--ok)" : "var(--ink-3)" }}>
          <i style={{ width: 8, height: 8, borderRadius: 2, background: on ? "var(--ok)" : "#C3CAD4", display: "inline-block" }} />
          {on ? "Capturing" : "Idle"}
        </span>
      </div>

      <div style={{ padding: 16, display: "grid", gap: 16 }}>
        {/* target + summary */}
        <div style={{ display: "flex", gap: 16, alignItems: "center", background: "var(--card)", border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
          <ScoreRing value={(state?.count ?? 0) > 0 ? score : null} size={72} color={scoreColor} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="mono" style={{ color: "var(--ink-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{host || "No active tab"}</div>
            <div style={{ display: "flex", gap: 20, margin: "6px 0 8px" }}>
              <div><div className="mono" style={{ fontSize: 18, fontWeight: 600 }}>{loading ? <span className="sk" style={{ width: 28 }} /> : (state?.count ?? 0)}</div><div style={{ fontSize: 12, color: "var(--ink-3)" }}>Requests</div></div>
              <div><div className="mono" style={{ fontSize: 18, fontWeight: 600 }}>{loading ? <span className="sk" style={{ width: 28 }} /> : findings.length}</div><div style={{ fontSize: 12, color: "var(--ink-3)" }}>Findings</div></div>
            </div>
            <div className="mono" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {counts.length
                ? counts.map(([s, n]) => <span key={s} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: sevColor[s], display: "inline-block" }} />{n} {s}</span>)
                : <span style={{ color: "var(--ink-3)" }}>{state?.count ? "No findings yet" : "Nothing captured"}</span>}
            </div>
          </div>
        </div>

        {/* capture */}
        <button className={on ? "stop" : "primary"} style={{ height: 40, fontSize: 14 }} onClick={toggle} disabled={busy || tabId == null}>
          <IconRecord />{on ? "Stop capture" : "Start capture"}
        </button>
        {err && <div style={{ fontSize: 12, color: "var(--crit)", marginTop: -8 }}>{err}</div>}

        {/* findings */}
        <section>
          <div style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 6 }}>Top findings</div>
          <div style={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 12, overflow: "hidden" }}>
            {loading
              ? [0, 1, 2].map(i => <div key={i} style={{ padding: "9px 12px", borderTop: i ? "1px solid var(--line)" : "none" }}><span className="sk" style={{ width: `${60 + i * 10}%` }} /></div>)
              : findings.slice(0, 4).map((f, i) => (
              <div key={i} title={`${f.detail} ${f.where}`} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderTop: i ? "1px solid var(--line)" : "none" }}>
                <i style={{ width: 8, height: 8, borderRadius: 2, background: sevColor[f.sev], flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.title}</span>
                <span className="mono" style={{ color: "var(--ink-3)" }}>{f.sev}</span>
              </div>
            ))}
            {!findings.length && <div style={{ padding: "12px", color: "var(--ink-3)" }}>Findings show up here as traffic is captured</div>}
          </div>
          {findings.length > 4 && <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 6 }}>{findings.length - 4} more in the dashboard</div>}
        </section>

        {/* recent */}
        <section>
          <div style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 6 }}>Recent requests</div>
          <div style={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 12, padding: "4px 0" }}>
            {recent.slice(0, 5).map((r, i) => (
              <div key={i} className="mono" style={{ display: "flex", gap: 8, padding: "5px 12px" }}>
                <b style={{ width: 40, flexShrink: 0, color: r.method === "POST" ? "#B45309" : "var(--ink-2)" }}>{r.method}</b>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--ink-2)" }} title={r.url}>{pathOf(r.url)}</span>
              </div>
            ))}
            {!recent.length && <div style={{ padding: "8px 12px", color: "var(--ink-3)" }}>No requests yet</div>}
          </div>
        </section>

        {/* actions: full-width primary, then equal secondaries with icons */}
        <div style={{ display: "grid", gap: 8 }}>
          <button className="primary" style={{ height: 36, whiteSpace: "nowrap" }} disabled={tabId == null} onClick={() => send("popup-open", tabId)}>
            View details<IconExternal />
          </button>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <div style={{ position: "relative" }}>
              <button style={{ height: 32, fontSize: 12, width: "100%" }} onClick={() => setExOpen(!exOpen)} disabled={tabId == null}><IconDownload />{done ? "Saved" : "Export"}</button>
              {exOpen && (
                <div style={{ position: "absolute", bottom: 38, left: 0, width: 180, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 10, boxShadow: "0 8px 24px rgb(17 24 39 / .14)", padding: 4, zIndex: 30 }}>
                  <button className="mini-item" onClick={exportMd} disabled={!state?.count}><IconDownload />RECON.md</button>
                  <button className="mini-item" onClick={designMd} disabled={!state?.hasDesign} title={state?.hasDesign ? "" : "Take a Shot first"}><IconList />DESIGN.md</button>
                </div>
              )}
            </div>
            <button style={{ height: 32, fontSize: 12 }} onClick={shot} disabled={shotBusy || tabId == null}><IconCamera />{shotBusy ? "…" : shotDone ? "Saved" : "Shot"}</button>
            <button style={{ height: 32, fontSize: 12 }} onClick={clear} disabled={!state?.count}><IconTrash />Clear</button>
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
