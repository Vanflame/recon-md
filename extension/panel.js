const tabId = chrome.devtools.inspectedWindow.tabId;
const port = chrome.runtime.connect({ name: "recon-panel" });
port.postMessage({ tabId, cmd: "get" });

let rows = [];
let selected = null;

const $ = id => document.getElementById(id);
const tbody = $("reqBody"), statusEl = $("status"), filterEl = $("filter"), typeEl = $("typeFilter");

$("btnStart").onclick = () => port.postMessage({ tabId, cmd: "start" });
$("btnClear").onclick = () => port.postMessage({ tabId, cmd: "clear" });
$("btnExport").onclick = () => port.postMessage({ tabId, cmd: "report" });
$("btnFindings").onclick = showFindings;
$("dClose").onclick = () => $("drawer").classList.add("hidden");
$("mClose").onclick = () => $("modal").classList.add("hidden");
$("dCopy").onclick = copyCurl;
filterEl.oninput = typeEl.onchange = render;

document.querySelectorAll(".dtabs button").forEach(b =>
  b.onclick = () => { document.querySelectorAll(".dtabs button").forEach(x => x.classList.remove("on")); b.classList.add("on"); renderDetail(); });

port.onMessage.addListener(msg => {
  if (msg.type === "state") {
    rows = msg.requests;
    statusEl.textContent = msg.attached
      ? `capturing — ${rows.length} requests (since ${msg.startedAt || "?"})`
      : "idle — Start capture to attach debugger";
    statusEl.className = msg.attached ? "on" : "";
    $("btnStart").textContent = msg.attached ? "Stop capture" : "Start capture";
    $("btnStart").onclick = () => port.postMessage({ tabId, cmd: msg.attached ? "stop" : "start" });
    render();
  } else if (msg.type === "update") {
    render(); // cheap: re-render on each response; ok for our scale
  } else if (msg.type === "report") {
    download("RECON.md", msg.markdown);
  } else if (msg.type === "error") {
    statusEl.textContent = msg.message;
  }
});

function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }

function render() {
  const f = filterEl.value.toLowerCase(), tf = typeEl.value;
  tbody.innerHTML = "";
  for (const r of rows) {
    if (tf && r.type !== tf) continue;
    if (f && !(r.url.toLowerCase().includes(f) || r.method.toLowerCase().includes(f) || String(r.status || "").includes(f))) continue;
    const tr = document.createElement("tr");
    if (selected === r.id) tr.className = "sel";
    const st = r.status == null ? "…" : r.status;
    tr.innerHTML = `<td class="m m-${esc(r.method)}">${esc(r.method)}</td><td class="url" title="${esc(r.url)}">${esc(shorten(r.url))}</td><td class="t">${esc(r.type)}</td><td class="s st-${String(st)[0]}">${st}</td>`;
    tr.onclick = () => { selected = r.id; render(); openDetail(r.id); };
    tbody.appendChild(tr);
  }
  tbody.parentElement && (tbody.lastElementChild && tbody.lastElementChild.scrollIntoView({ block: "nearest" }));
}

function shorten(url) {
  try { const u = new URL(url); return u.pathname + u.search; } catch { return url; }
}

let detailCache = null;
function openDetail(id) {
  chrome.runtime.sendMessage({ cmd: "detail", tabId, id }, res => {
    if (!res || !res.ok) return;
    detailCache = res.detail;
    $("dTitle").textContent = `${detailCache.method} ${shorten(detailCache.url)}`;
    $("drawer").classList.remove("hidden");
    renderDetail();
  });
}

function hdrs(h) {
  if (!h) return "(none)";
  return Object.keys(h).map(k => `${k}: ${h[k]}`).join("\n");
}

function renderDetail() {
  if (!detailCache) return;
  const t = document.querySelector(".dtabs button.on").dataset.tab;
  const d = detailCache;
  let out = "";
  if (t === "headers") {
    out = `${d.method} ${d.url}\nStatus: ${d.status ?? "…"}   Type: ${d.type}   MIME: ${d.mimeType || "-"}\n\n== Request headers ==\n${hdrs(d.reqHeaders)}\n\n== Response headers ==\n${hdrs(d.respHeaders)}`;
  } else if (t === "payload") {
    out = d.postData ? pretty(d.postData) : "(no request body)";
  } else {
    out = d.bodyError ? `(body unavailable: ${d.bodyError})`
        : d.body == null ? "(empty or not yet loaded)"
        : d.base64 ? `[base64, ${d.body.length} chars]\n${d.body.slice(0, 5000)}`
        : pretty(d.body);
  }
  $("dContent").textContent = out;
}

function pretty(s) {
  try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; }
}

function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function copyCurl() {
  if (!detailCache) return;
  const d = detailCache;
  const parts = [`curl -X ${d.method} ${shq(d.url)}`];
  for (const k in (d.reqHeaders || {})) {
    if (/^(cookie|content-length|host|connection|accept-encoding)$/i.test(k)) continue;
    parts.push(`  -H ${shq(k + ": " + d.reqHeaders[k])}`);
  }
  if (d.postData) parts.push(`  --data ${shq(d.postData)}`);
  navigator.clipboard.writeText(parts.join(" \\\n"));
  $("dCopy").textContent = "copied!";
  setTimeout(() => $("dCopy").textContent = "copy as curl", 900);
}

function showFindings() {
  chrome.runtime.sendMessage({ cmd: "audit", tabId }, res => {
    const list = $("fList");
    list.innerHTML = "";
    if (!res || !res.ok || !res.findings.length) { list.innerHTML = "<p style='color:#9da7b3'>No findings.</p>"; }
    else for (const f of res.findings) {
      const el = document.createElement("div");
      el.className = "f " + f.sev;
      el.innerHTML = `<b>${esc(f.sev)}</b>${esc(f.title)}<br>${esc(f.detail)}<span class="u">${esc(f.where)}</span>`;
      list.appendChild(el);
    }
    $("modal").classList.remove("hidden");
  });
}

function download(name, text) {
  const blob = new Blob([text], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
