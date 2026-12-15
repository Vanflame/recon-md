// Recon MD — background service worker.
// Attaches chrome.debugger to a tab, records Network events with bodies,
// and serves captured data + audit results to the DevTools panel.

const sessions = new Map(); // tabId -> { attached, startedAt, requests: Map, order: [] }

// Per-install identity: a random UUID persisted in extension storage. Sessions are
// keyed "<installId>-<tabId>" so different installs never collide on the dashboard.
let _installId = null;
async function installId() {
  if (_installId) return _installId;
  const r = await chrome.storage.local.get("recon_install_id");
  _installId = r.recon_install_id || crypto.randomUUID().slice(0, 12);
  if (!r.recon_install_id) await chrome.storage.local.set({ recon_install_id: _installId });
  return _installId;
}
// seq rotates when the tab navigates to a different registrable site — each
// site gets its own dashboard session instead of merging into one.
// seq survives service-worker restarts via chrome.storage.session — otherwise
// a restart would reset it to 0 and merge the new site's data into the old key.
let _seqs = {};
chrome.storage.session.get("recon_seqs").then(r => { _seqs = r.recon_seqs || {}; }).catch(() => {});
function bumpSeq(tabId) { _seqs[tabId] = (_seqs[tabId] || 0) + 1; chrome.storage.session.set({ recon_seqs: _seqs }).catch(() => {}); }
async function skey(tabId) { return `${await installId()}-${tabId}${_seqs[tabId] ? "-" + _seqs[tabId] : ""}`; }

// ---------------- dashboard mirror ----------------
// Dashboard base URL — set recon_dashboard in manifest.json; falls back to local dev.
const DASH = (chrome.runtime.getManifest().recon_dashboard || "http://localhost:4173").replace(/\/$/, "");
const pendingPush = new Map(); // tabId -> timeout

async function pushToDashboard(tabId, clear = false) {
  const s = sessions.get(tabId);
  if (!s) return;
  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch (_) {}
  const entries = getEntries(tabId).map(e => ({
    id: e.id, url: e.url, method: e.method, type: e.type, status: e.status,
    mimeType: e.mimeType, reqHeaders: e.reqHeaders, respHeaders: e.respHeaders,
    postData: e.postData, body: e.body, base64: e.base64, ts: e.ts,
  }));
  try {
    await fetch(`${DASH}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabId: await skey(tabId), url: tab && tab.url, title: tab && tab.title, favicon: tab && tab.favIconUrl, clear, requests: entries }),
    });
  } catch (_) { /* dashboard offline — fine */ }
}

// Extract the page's design system: palette, type, radii, shadows, motion,
// CSS variables, breakpoints. Read-only, runs in the page via the debugger.
async function runDesign(tabId, force) {
  const s = sess(tabId);
  if (!s.attached && !force) return;
  try {
    const r = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
      returnByValue: true, awaitPromise: true,
      expression: `(async () => {
        const els = [document.documentElement, document.body, ...document.querySelectorAll("*")].slice(0, 1500);
        const bump = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
        const colors = {}, bgs = {}, fonts = {}, radii = {}, shadows = {}, durs = {}, eases = {};
        const disps = {}, gaps = {}, pads = {}, mws = {}, grads = {}, fsizes = {}, bgUrls = {}, animMap = {};
        for (const el of els) {
          const cs = getComputedStyle(el);
          bump(colors, cs.color);
          bump(bgs, cs.backgroundColor === "rgba(0, 0, 0, 0)" ? null : cs.backgroundColor);
          bump(fonts, cs.fontFamily.split(",")[0].trim().replace(/["']/g, "") + " · " + cs.fontWeight);
          bump(radii, cs.borderRadius === "0px" ? null : cs.borderRadius);
          bump(shadows, cs.boxShadow === "none" ? null : cs.boxShadow);
          if (cs.transitionDuration !== "0s") { bump(durs, cs.transitionDuration); bump(eases, cs.transitionTimingFunction); }
          if (cs.animationDuration !== "0s") { bump(durs, cs.animationDuration); bump(eases, cs.animationTimingFunction); }
          if (cs.animationName !== "none") {
            const name = cs.animationName.split(",")[0].trim();
            const e = animMap[name] || (animMap[name] = { n: 0, samples: [] });
            e.n++;
            if (e.samples.length < 3) {
              const r = el.getBoundingClientRect();
              e.samples.push({
                tag: el.tagName.toLowerCase() + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/)[0] : ""),
                w: Math.round(r.width), h: Math.round(r.height),
                bg: cs.backgroundColor === "rgba(0, 0, 0, 0)" ? null : cs.backgroundColor,
                color: cs.color, radius: cs.borderRadius === "0px" ? null : cs.borderRadius, opacity: cs.opacity,
                dur: cs.animationDuration, ease: cs.animationTimingFunction, iter: cs.animationIterationCount,
              });
            }
          }
          if (cs.display === "flex" || cs.display === "grid" || cs.display === "inline-flex" || cs.display === "inline-grid") {
            bump(disps, cs.display);
            bump(gaps, cs.gap === "normal" || cs.gap === "0px" ? null : cs.gap);
          }
          bump(pads, /^\\d+(\\.\\d+)?px/.test(cs.paddingTop) && cs.paddingTop !== "0px" ? cs.paddingTop : null);
          bump(mws, cs.maxWidth !== "none" && parseFloat(cs.maxWidth) > 200 ? cs.maxWidth : null);
          bump(fsizes, cs.fontSize);
          if (cs.backgroundImage && cs.backgroundImage !== "none") {
            bump(grads, cs.backgroundImage.includes("gradient") ? cs.backgroundImage.slice(0, 300) : null);
            const m = cs.backgroundImage.match(/url\\(["']?([^"')]+)["']?\\)/);
            if (m && m[1].startsWith("http")) bump(bgUrls, m[1]);
          }
        }
        // color coverage: each element's background weighted by rendered area
        const cov = {};
        for (const el of els) {
          const cs = getComputedStyle(el);
          const bg = cs.backgroundColor;
          if (bg === "rgba(0, 0, 0, 0)") continue;
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          cov[bg] = (cov[bg] || 0) + Math.min(r.width * r.height, 4000000);
        }
        const covTotal = Object.values(cov).reduce((a, b) => a + b, 0) || 1;
        // rect-sum coverage: overcounts occluded backgrounds — the accurate
        // version is "coverage" posted from the frame grid samples; this is
        // only a fallback when a session has no frames (plain capture)
        const coverageApprox = Object.entries(cov).sort((a, b) => b[1] - a[1]).slice(0, 10)
          .map(([v, a]) => ({ v, n: Math.round(a / covTotal * 1000) / 10 }));
        // page structure: landmark sections with headings and bounds
        const clean = s => (s || "").replace(/\\s+/g, " ").trim().slice(0, 80);
        const sections = [];
        const landmarks = document.querySelectorAll("header, nav, main, section, footer, aside, [role=banner], [role=navigation], [role=main], [role=contentinfo]");
        for (const el of [...landmarks].slice(0, 40)) {
          const r = el.getBoundingClientRect();
          if (r.width < 200 || r.height < 40) continue;
          const h = el.querySelector("h1,h2,h3");
          const cs = getComputedStyle(el);
          const bgI = cs.backgroundImage && cs.backgroundImage !== "none" ? cs.backgroundImage.slice(0, 200) : null;
          sections.push({
            tag: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : ""),
            heading: h ? clean(h.textContent) : null,
            display: cs.display, w: Math.round(r.width), h: Math.round(r.height),
            cols: cs.display === "grid" ? cs.gridTemplateColumns.split(" ").length : null,
            bg: cs.backgroundColor === "rgba(0, 0, 0, 0)" ? null : cs.backgroundColor,
            bgImg: bgI, color: cs.color, font: cs.fontFamily.split(",")[0].trim().replace(/["']/g, ""),
            fs: cs.fontSize, pad: cs.padding, radius: cs.borderRadius === "0px" ? null : cs.borderRadius,
            kids: (() => { const m = {}; for (const c of el.children) { const t = c.tagName.toLowerCase(); m[t] = (m[t] || 0) + 1; } return Object.entries(m).slice(0, 8).map(([t, n]) => t + (n > 1 ? "×" + n : "")).join(", "); })(),
          });
        }
        // heading outline
        const outline = [...document.querySelectorAll("h1,h2,h3")].slice(0, 20).map(h => h.tagName.toLowerCase() + " " + clean(h.textContent)).filter(t => t.length > 3);

        // scroll-driven scenes: animation-timeline (scroll/view) + tall sticky wrappers
        const scenes = [];
        for (const el of els) {
          const cs = getComputedStyle(el);
          if (cs.animationTimeline && cs.animationTimeline !== "auto") {
            const r = el.getBoundingClientRect();
            scenes.push({ tag: el.tagName.toLowerCase(), timeline: cs.animationTimeline.slice(0, 120), anim: cs.animationName, h: Math.round(r.height) });
          }
          if (cs.position === "sticky") {
            const p = el.parentElement, pr = p && p.getBoundingClientRect(), r = el.getBoundingClientRect();
            if (pr && pr.height > r.height * 1.5 && r.height > 300) {
              scenes.push({ tag: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/)[0] : ""), timeline: "sticky-scroll-scene", anim: null, h: Math.round(pr.height) });
            }
          }
        }
        // media inventory: video, iframe embeds, canvas, lottie
        const videos = [...document.querySelectorAll("video")].map(v => v.currentSrc || v.src || (v.querySelector("source") || {}).src || "inline").filter(Boolean).slice(0, 10);
        const iframes = [...document.querySelectorAll("iframe")].map(f => f.src).filter(s => s && s.startsWith("http")).slice(0, 10);
        // JS-driven (WAAPI) animations: getAnimations exposes keyframes for
        // GSAP/Web Animations effects that have no @keyframes rules
        const waapi = [];
        try {
          for (const a of document.getAnimations().slice(0, 40)) {
            const eff = a.effect, tgt = eff && eff.target;
            const kf = (eff && eff.getKeyframes ? eff.getKeyframes() : []).slice(0, 8)
              .map(k => { const { offset, easing, composite, ...rest } = k; return { o: offset, p: rest }; });
            if (!kf.length) continue;
            const t = eff.getTiming ? eff.getTiming() : {};
            waapi.push({
              sel: tgt ? tgt.tagName.toLowerCase() + (tgt.id ? "#" + tgt.id : "") + (typeof tgt.className === "string" && tgt.className.trim() ? "." + tgt.className.trim().split(/\\s+/)[0] : "") : "?",
              dur: t.duration, iter: t.iterations, ease: String(t.easing || "").slice(0, 60), delay: t.delay, kf,
            });
          }
        } catch (e) {}
        // live canvas check: sample pixels twice 400ms apart — change = time-driven render
        const canvasList = [...document.querySelectorAll("canvas")].slice(0, 8);
        const snap1 = canvasList.map(c => { try { return c.toDataURL().length; } catch (e) { return -1; } });
        // text mutation watch: typing/chat demos mutate textContent continuously
        const liveText = new Map();
        try {
          const mo = new MutationObserver(ms => {
            for (const m of ms) {
              let el = m.target.nodeType === 3 ? m.target.parentElement : m.target;
              while (el && el !== document.body) {
                if (el.querySelectorAll("*").length < 12) {
                  const sel = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/)[0] : "");
                  if (!liveText.has(sel)) liveText.set(sel, (el.textContent || "").trim().slice(0, 100));
                  break;
                }
                el = el.parentElement;
              }
            }
          });
          mo.observe(document.documentElement, { characterData: true, childList: true, subtree: true });
          await new Promise(r => setTimeout(r, 1600));
          mo.disconnect();
        } catch (e) {}
        const snap2 = canvasList.map(c => { try { return c.toDataURL().length; } catch (e) { return -1; } });
        const mediaInfo = {
          videos, iframes,
          canvases: canvasList.map((c, i) => {
            const r = c.getBoundingClientRect(), cs = getComputedStyle(c);
            return { w: Math.round(r.width), h: Math.round(r.height), fixed: cs.position === "fixed", id: c.id || null,
              live: snap1[i] >= 0 && snap2[i] >= 0 ? snap1[i] !== snap2[i] : null };
          }),
          lottie: document.querySelectorAll("lottie-player, dotlottie-player").length,
        };
        const liveTextArr = [...liveText.entries()].slice(0, 15).map(([sel, txt]) => ({ sel, txt }));
        const keyframes = [], kfBodies = {}, vars = {}, media = new Set(), varRefs = new Set();
        const walk = rs => { for (const r of rs) {
          if (r.type === 7) { keyframes.push(r.name); kfBodies[r.name] = r.cssText.slice(0, 800); }
          else if (r.cssRules) {
            if (r instanceof CSSMediaRule) for (const m of r.media) if (/\\d+px/.test(m)) media.add(m);
            walk(r.cssRules);
          }
          for (const m of (r.cssText || "").matchAll(/var\\((--[\\w-]+)/g)) varRefs.add(m[1]);
          if (r.style) for (const n of r.style) if (n.startsWith("--")) vars[n] = r.style.getPropertyValue(n).trim();
        }};
        for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch (e) {} }
        // keep only vars actually referenced somewhere — kills doc-page/framework leftovers
        for (const k of Object.keys(vars)) if (!varRefs.has(k)) delete vars[k];
        const top = (m, n = 12) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([v, n]) => ({ v, n }));
        const ff = [...document.fonts].map(f => f.family.replace(/"/g, "") + " " + f.weight + " " + f.style);
        return {
          title: document.title, url: location.href,
          metaTheme: (document.querySelector('meta[name=theme-color]') || {}).content || null,
          colors: top(colors, 15), backgrounds: top(bgs, 15), fonts: top(fonts, 15),
          fontFaces: [...new Set(ff)].slice(0, 20),
          radii: top(radii, 10), shadows: top(shadows, 10), durations: top(durs, 10), easings: top(eases, 10),
          keyframes: [...new Set(keyframes)].slice(0, 30), kfBodies, cssVars: vars, media: [...media].slice(0, 10),
          gradients: top(grads, 8), fontSizes: top(fsizes, 15),
          assets: { images: [...document.images].map(i => i.src).filter(s => s.startsWith("http")).slice(0, 25), bgImages: Object.keys(bgUrls).slice(0, 15) },
          displays: top(disps, 6), gaps: top(gaps, 12), paddings: top(pads, 12), maxWidths: top(mws, 8), coverageApprox,
          sections: sections.slice(0, 30), outline, scenes: scenes.slice(0, 15), mediaInfo, waapi: waapi.slice(0, 25), liveText: liveTextArr,
          animUsage: Object.entries(animMap).sort((a, b) => b[1].n - a[1].n).slice(0, 15)
            .map(([v, e]) => ({ v, n: e.n, samples: e.samples })),
          counts: { elements: document.querySelectorAll("*").length, images: document.images.length, svgs: document.querySelectorAll("svg").length },
        };
      })()`,
    });
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!r || !r.result || !r.result.value) {
      // surface eval failures instead of silently dropping the design data
      const err = r && r.exceptionDetails && r.exceptionDetails.exception
        ? String(r.exceptionDetails.exception.description || r.exceptionDetails.exception.value)
        : "design eval returned no value";
      console.warn("[recon] design extract failed:", err);
      try {
        await fetch(`${DASH}/api/ingest`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tabId: await skey(tabId), url: tab && tab.url, title: tab && tab.title, favicon: tab && tab.favIconUrl, design: { _error: err }, requests: [] }),
        });
      } catch (_) {}
      return;
    }
    await fetch(`${DASH}/api/ingest`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabId: await skey(tabId), url: tab && tab.url, title: tab && tab.title, favicon: tab && tab.favIconUrl, design: r.result.value, requests: [] }),
    });
    sess(tabId).designAt = Date.now();
  } catch (_) {}
}

function queuePush(tabId, clear = false, delay = 1000) {
  if (pendingPush.has(tabId)) clearTimeout(pendingPush.get(tabId));
  pendingPush.set(tabId, setTimeout(() => { pendingPush.delete(tabId); pushToDashboard(tabId, clear); }, delay));
}

// server-state cache: the dashboard holds the durable session (the SW can
// restart and lose the local buffer). Fetches are deduped and cached so the
// popup paints one consistent number instead of bouncing local → server.
const _srv = new Map(); // tabId -> { t, count, findings, recent }
const _srvInflight = new Map();
function refreshServer(tabId) {
  if (_srvInflight.has(tabId)) return _srvInflight.get(tabId);
  const p = (async () => {
    try {
      const j = await fetch(`${DASH}/api/state?tabId=${await skey(tabId)}`).then(r => r.json());
      if (j && j.ok && j.session) {
        _srv.set(tabId, {
          t: Date.now(),
          count: (j.requests || []).length,
          findings: j.findings || [],
          recent: (j.requests || []).slice(-12).reverse().map(e => ({ method: e.method, url: e.url })),
        });
      } else _srv.delete(tabId);
    } catch (_) {}
  })().finally(() => _srvInflight.delete(tabId));
  _srvInflight.set(tabId, p);
  return p;
}

function sess(tabId) {
  if (!sessions.has(tabId)) {
    sessions.set(tabId, { attached: false, startedAt: null, requests: new Map(), order: [], site: null, seq: 0, designAt: 0 });
  }
  return sessions.get(tabId);
}

const MAX_BODY = 200 * 1024; // keep stored body under 200KB per request

function setBadge(tabId, on) {
  chrome.action.setBadgeText({ tabId, text: on ? "REC" : "" }).catch(() => {});
  if (on) chrome.action.setBadgeBackgroundColor({ tabId, color: "#D92D3B" }).catch(() => {});
}

async function attach(tabId) {
  const s = sess(tabId);
  if (s.attached) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    await chrome.debugger.sendCommand({ tabId }, "Network.enable", { maxPostDataSize: 1024 * 1024 });
    await chrome.debugger.sendCommand({ tabId }, "Page.enable", {}).catch(() => {});
    s.attached = true;
    s.startedAt = s.startedAt || new Date().toISOString();
    try { const t = await chrome.tabs.get(tabId); if (t.url && /^https?:/.test(t.url)) s.site = siteOf(new URL(t.url).host); } catch (_) {}
    setBadge(tabId, true);
    broadcast(tabId);
    // design extraction runs automatically: once shortly after attach, and
    // again on every completed navigation while capture is on
    setTimeout(() => { if (sess(tabId).attached) runDesign(tabId); }, 1800);
  } catch (e) {
    sendToPanel(tabId, { type: "error", message: "Attach failed: " + e.message });
    throw e;
  }
}

async function detach(tabId) {
  const s = sess(tabId);
  try { if (s.attached) await chrome.debugger.detach({ tabId }); } catch (_) {}
  s.attached = false;
  setBadge(tabId, false);
  broadcast(tabId);
}

// Full-page hi-res screenshot via the debugger. Scrolls the page first so
// lazy-loaded / animation-gated content mounts before the capture.
async function evalJs(tabId, expression) {
  const r = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result?.value;
}

function u8b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }

// Downscale a data-URL image to width w — keeps DESIGN.md/preview payloads small.
async function shrink(dataUrl, w, q = 0.6) {
  try {
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const h = Math.max(1, Math.round(bmp.height * (w / bmp.width)));
    const c = new OffscreenCanvas(w, h);
    c.getContext("2d").drawImage(bmp, 0, 0, w, h);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: q });
    return "data:image/jpeg;base64," + u8b64(new Uint8Array(await blob.arrayBuffer()));
  } catch (_) { return null; }
}

// Wrap a JPEG in a single-page PDF (image fills the page). Visual export — matches the screenshot.
function jpegToPdf(jpgB64, cssW, cssH) {
  try {
    const jpg = Uint8Array.from(atob(jpgB64), c => c.charCodeAt(0));
    // parse JPEG SOF marker for pixel dims
    let iw = 0, ih = 0;
    for (let i = 2; i + 9 < jpg.length;) {
      if (jpg[i] !== 0xff) break;
      const m = jpg[i + 1], len = (jpg[i + 2] << 8) | jpg[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { ih = (jpg[i + 5] << 8) | jpg[i + 6]; iw = (jpg[i + 7] << 8) | jpg[i + 8]; break; }
      i += 2 + len;
    }
    if (!iw || !ih) { iw = Math.round(cssW * 2) || 1200; ih = Math.round(cssH * 2) || 1600; }
    // page in points (css px * 0.75); PDF readers cap MediaBox at ~14400pt
    let pw = Math.max(72, Math.round(cssW * 0.75)), ph = Math.max(72, Math.round(cssH * 0.75));
    if (ph > 14400) { pw = Math.round(pw * (14400 / ph)); ph = 14400; }
    const chunks = []; let size = 0;
    const enc = new TextEncoder();
    const put = s => { const b = enc.encode(s); chunks.push(b); size += b.length; };
    const offs = [];
    const mark = () => offs.push(size);
    put("%PDF-1.4\n");
    mark(); put("1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n");
    mark(); put("2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n");
    mark(); put(`3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>endobj\n`);
    mark(); put(`4 0 obj<</Type/XObject/Subtype/Image/Width ${iw}/Height ${ih}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`);
    chunks.push(jpg); size += jpg.length;
    put("\nendstream endobj\n");
    const cs = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    mark(); put(`5 0 obj<</Length ${cs.length}>>stream\n${cs}\nendstream endobj\n`);
    const xref = size;
    put("xref\n0 6\n0000000000 65535 f \n");
    for (let i = 1; i <= 5; i++) put(String(offs[i - 1]).padStart(10, "0") + " 00000 n \n");
    put(`trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
    const out = new Uint8Array(size); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    let bin = "";
    for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return "data:application/pdf;base64," + btoa(bin);
  } catch (_) { return null; }
}

async function screenshot(tabId) {
  const s = sess(tabId);
  // Shot works without a running capture: attach just for the shot, then release.
  const attachedHere = !s.attached;
  if (attachedHere) {
    try {
      await chrome.debugger.attach({ tabId }, "1.3");
      await chrome.debugger.sendCommand({ tabId }, "Page.enable", {}).catch(() => {});
    } catch (e) { throw new Error("Attach failed: " + e.message); }
  }
  const dimsRes = (await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
    awaitPromise: true, returnByValue: true,
    expression: `(async () => {
      const vh = window.innerHeight;
      const max = Math.min(document.documentElement.scrollHeight, 30000);
      const steps = Math.max(1, Math.min(20, Math.ceil(max / (vh * 0.8))));
      const step = max / steps;
      for (let y = 0; y < max; y += step) {
        window.scrollTo(0, y);
        await new Promise(r => setTimeout(r, 140));
      }
      window.scrollTo(0, 1); window.scrollTo(0, 0);
      await new Promise(r => setTimeout(r, 900));
      return { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight };
    })()`,
  })).result?.value || { w: 1280, h: 800 };
  // Scroll-frame pass: the beyond-viewport shot paints the final layout state, so
  // scroll-driven backgrounds/scenes only exist while scrolling. Capture real
  // viewport frames at spaced positions so the preview shows every scroll state.
  // Kick off design extraction now — its 1.6s mutation-observer wait overlaps
  // the frame pass below instead of running after it. Same debugger session,
  // interleaved commands are fine.
  const designPromise = runDesign(tabId, true).catch(() => {});
  const frames = [];
  try {
    const NF = 11, max = Math.max(0, dimsRes.h - (await evalJs(tabId, "window.innerHeight") || 800));
    for (let i = 0; i <= NF; i++) {
      const y = Math.round(max * i / NF);
      // scroll + settle + color read in ONE eval — halves debugger round-trips
      const meta = await evalJs(tabId, `(async()=>{window.scrollTo(0,${y});await new Promise(r=>setTimeout(r,180));const el=document.elementFromPoint(innerWidth/2,innerHeight*0.6)||document.body;const cs=getComputedStyle(el);return {bg:cs.backgroundColor,ink:cs.color}})()`).catch(() => null);
      const f = await chrome.debugger.sendCommand({ tabId }, "Page.captureScreenshot", { format: "jpeg", quality: 55 });
      frames.push({ y, data: (await shrink("data:image/jpeg;base64," + f.data, 640)) || "data:image/jpeg;base64," + f.data, bg: meta && meta.bg, ink: meta && meta.ink });
    }
    await evalJs(tabId, "window.scrollTo(0, 0)");
    await new Promise(r => setTimeout(r, 300));
  } catch (_) {}
  // TRUE coverage: decode each frame and count real pixels — text, gradients,
  // images all count (element bg sampling misses orange headlines painted as
  // text). Pixels quantized to 4 bits/channel so near-tones merge.
  let gridCov = null;
  try {
    const pix = {};
    let pixTotal = 0;
    for (const fr of frames) {
      const bmp = await createImageBitmap(await (await fetch(fr.data)).blob());
      const w = 160, h = Math.max(1, Math.round(bmp.height * w / bmp.width));
      const cv = new OffscreenCanvas(w, h);
      const cx = cv.getContext("2d");
      cx.drawImage(bmp, 0, 0, w, h);
      const d = cx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.length; i += 4) {
        const k = `${d[i] & 224},${d[i + 1] & 224},${d[i + 2] & 224}`;
        pix[k] = (pix[k] || 0) + 1;
      }
      pixTotal += d.length / 4;
      bmp.close();
    }
    if (pixTotal) {
      // merge near-identical buckets: quantization splits one dark section into
      // several near-black rows; merge within per-channel distance 56 so real
      // accent colors (orange headlines) aren't crowded off the top-10
      const raw = Object.entries(pix).sort((a, b) => b[1] - a[1])
        .map(([k, n]) => ({ c: k.split(",").map(Number), n }));
      const merged = [];
      for (const b of raw) {
        const host = merged.find(m => Math.abs(m.c[0] - b.c[0]) + Math.abs(m.c[1] - b.c[1]) + Math.abs(m.c[2] - b.c[2]) <= 56);
        if (host) { host.n += b.n; host.c = host.c.map((v, i) => Math.round((v * host.w + b.c[i] * b.n) / (host.w + b.n))); host.w += b.n; }
        else merged.push({ c: b.c, n: b.n, w: b.n });
      }
      gridCov = merged.sort((a, b) => b.n - a.n).slice(0, 10)
        .map(m => ({ v: `rgb(${m.c[0]}, ${m.c[1]}, ${m.c[2]})`, n: Math.round(m.n / pixTotal * 1000) / 10 }));
    }
  } catch (_) {}
  // JPEG q85: full-page PNGs are multi-MB and slow to encode + ship.
  // The PDF is built from the same JPEG — printToPDF re-renders with print styles
  // and drops video/print-hidden heroes, so an image-PDF is the faithful export.
  const shot = await chrome.debugger.sendCommand({ tabId }, "Page.captureScreenshot", { format: "jpeg", quality: 92, captureBeyondViewport: true, fromSurface: true });
  const dataUrl = "data:image/jpeg;base64," + shot.data;
  const pdfUrl = jpegToPdf(shot.data, dimsRes.w, dimsRes.h);
  const shotSmall = await shrink(dataUrl, 720, 0.65);
  let tab = null; try { tab = await chrome.tabs.get(tabId); } catch (_) {}
  let shotUp = dataUrl; // the variant that gets stored/uploaded (may be downscaled)
  // also stash on the dashboard session
  try {
    // split payloads — each ingest stays under the platform request-size limit
    const post = async p => {
      try { const r = await fetch(`${DASH}/api/ingest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return r.ok; }
      catch (_) { return false; }
    };
    const base = { tabId: await skey(tabId), url: tab && tab.url, title: tab && tab.title, favicon: tab && tab.favIconUrl, requests: [] };
    // full-page JPEGs on tall pages blow past the ~4.5MB ingest limit — retry
    // with a downscaled copy so the shot still lands instead of 404ing.
    if (!(await post({ ...base, screenshot: shotUp, shotSmall })) && dataUrl.length > 3_500_000) {
      shotUp = await shrink(dataUrl, 1600, 0.6);
      await post({ ...base, screenshot: shotUp, shotSmall });
    }
    if (pdfUrl) await post({ ...base, pdf: pdfUrl });
    if (frames.length) await post({ ...base, frames });
    if (gridCov) await post({ ...base, design: { coverage: gridCov } });
  } catch (_) {}
  // design extraction already started before the frame pass — just await it
  await designPromise;
  if (attachedHere) { try { await chrome.debugger.detach({ tabId }); } catch (_) {} }
  // open the shot locally — instant, no upload wait. The dashboard copy still
  // ships above for the session record; this page is just the fast viewer.
  let viewer = `${DASH}/shot?tabId=${await skey(tabId)}`; // fallback
  try {
    const shotId = Date.now().toString(36);
    const store = async img => {
      const r = await chrome.storage.local.get("recon_shots");
      const list = r.recon_shots || [];
      list.push(shotId);
      while (list.length > 5) { const old = list.shift(); await chrome.storage.local.remove("recon_shot_" + old); }
      await chrome.storage.local.set({ ["recon_shot_" + shotId]: { img, pdf: pdfUrl, url: tab && tab.url, title: tab && tab.title, ts: Date.now() }, recon_shots: list });
    };
    // local viewer has no upload limit — keep the full-res capture; fall back
    // to smaller variants only if storage itself rejects the write.
    try { await store(dataUrl); } catch (_) { try { await store(shotUp); } catch (_) { await store(shotSmall); } }
    viewer = chrome.runtime.getURL("capture.html?id=" + shotId);
  } catch (_) {}
  try { await chrome.tabs.create({ url: viewer }); } catch (_) {}
  return true;
}

// Chrome clears the badge on navigation — re-apply while capture is active.
// A completed load also refreshes the design extraction automatically.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const s = sessions.get(tabId);
  if (!s || !s.attached) return;
  if (info.status === "loading") setBadge(tabId, true);
  if (info.status === "complete") setTimeout(() => { if (sess(tabId).attached) runDesign(tabId); }, 800);
});
chrome.tabs.onRemoved.addListener(tabId => sessions.delete(tabId));

chrome.debugger.onDetach.addListener((src) => {
  const s = sessions.get(src.tabId);
  if (s) { s.attached = false; setBadge(src.tabId, false); broadcast(src.tabId); }
});

function reqEntry(e) {
  return {
    id: e.requestId, url: e.request.url, method: e.request.method,
    type: e.type || "Other",
    reqHeaders: e.request.headers || {},
    postData: e.request.postData || null,
    hasPostData: !!e.request.hasPostData,
    status: null, respHeaders: null, mimeType: null,
    body: null, base64: false, bodyError: null,
    ts: e.timestamp, wallTime: e.wallTime,
  };
}

chrome.debugger.onEvent.addListener(async (src, method, params) => {
  const s = sessions.get(src.tabId);
  if (!s || !s.attached) return;

  if (method === "Network.requestWillBeSent") {
    // cross-site navigation in the same tab: flush the old site's session,
    // then start a fresh one so captures stay isolated per site.
    if (params.type === "Document") {
      try {
        const newSite = siteOf(new URL(params.request.url).host);
        if (s.site && s.site !== newSite && s.order.length) {
          await pushToDashboard(src.tabId);
          bumpSeq(src.tabId); s.seq++;
          s.requests.clear(); s.order = []; s.designAt = 0;
          broadcast(src.tabId);
        }
        s.site = newSite;
      } catch (_) {}
    }
    if (!s.requests.has(params.requestId)) {
      s.order.push(params.requestId);
      s.requests.set(params.requestId, reqEntry(params));
    } else {
      // redirect — refresh entry
      const old = s.requests.get(params.requestId);
      Object.assign(old, reqEntry(params));
    }
  } else if (method === "Network.responseReceived") {
    const e = s.requests.get(params.requestId);
    if (!e) return;
    e.status = params.response.status;
    e.respHeaders = params.response.headers || {};
    e.mimeType = params.response.mimeType;
    e.type = params.type || e.type;
    // grab body (async)
    try {
      const r = await chrome.debugger.sendCommand(src, "Network.getResponseBody", { requestId: params.requestId });
      if (r && r.body != null) {
        e.base64 = r.base64Encoded;
        e.body = r.base64Encoded ? r.body.slice(0, MAX_BODY) : r.body.slice(0, MAX_BODY);
      }
    } catch (err) {
      e.bodyError = String(err && err.message || err);
    }
    sendToPanel(src.tabId, { type: "update", id: params.requestId });
    queuePush(src.tabId);
  } else if (method === "Network.requestWillBeSentExtraInfo") {
    const e = s.requests.get(params.requestId);
    if (e && params.headers) Object.assign(e.reqHeaders, params.headers);
  } else if (method === "Network.responseReceivedExtraInfo") {
    const e = s.requests.get(params.requestId);
    if (e && params.headers) e.respHeaders = { ...(e.respHeaders || {}), ...params.headers };
  }
});

// ---------------- audit engine ----------------

const SECRET_RE = /(api[_-]?key|secret|password|passwd|token|auth|session|private[_-]?key|bearer)/i;
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g;

function b64urlDecode(s) {
  try { return JSON.parse(atob(s.replace(/-/g, "+").replace(/_/g, "/"))); } catch { return null; }
}

function decodeJwt(tok) {
  const p = tok.split(".");
  return { header: b64urlDecode(p[0]), payload: b64urlDecode(p[1]) };
}

// same-registrable-domain check (last two labels) — api.foo.com is first-party
// to foo.com; googleapis.com / gstatic.com are third-party service noise.
function siteOf(host) { const p = host.split("."); return p.slice(-2).join("."); }
function sameSite(originA, originB) {
  try { return siteOf(new URL(originA).host) === siteOf(new URL(originB).host); } catch { return false; }
}

function audit(entries) {
  const findings = [];
  const add = (sev, title, detail, where, evidence) => findings.push({ sev, title, detail, where, evidence });
  const seen = new Set();
  let pageOrigin = null;
  for (const e of entries) { if (e.type === "Document") { try { pageOrigin = new URL(e.url).origin; } catch {} break; } }
  const thirdParty = o => pageOrigin && !sameSite(o, pageOrigin);

  for (const e of entries) {
    let u; try { u = new URL(e.url); } catch { continue; }
    const loc = u.origin + u.pathname;
    const rh = {}; for (const k in (e.respHeaders || {})) rh[k.toLowerCase()] = e.respHeaders[k];
    const qh = {}; for (const k in e.reqHeaders) qh[k.toLowerCase()] = e.reqHeaders[k];

    // missing security headers on documents
    if (e.type === "Document" && e.status && e.status < 400) {
      const checks = [
        ["content-security-policy", "No Content-Security-Policy"],
        ["strict-transport-security", "No HSTS"],
        ["x-content-type-options", "No X-Content-Type-Options"],
        ["x-frame-options", "No X-Frame-Options / frame-ancestors"],
        ["referrer-policy", "No Referrer-Policy"],
      ];
      for (const [h, t] of checks) {
        if (!rh[h] && !seen.has(t)) { seen.add(t); add("low", t, `${u.origin} response lacks ${h}.`, loc); }
      }
    }

    // CORS — skip /cdn-cgi/* (Cloudflare-managed beacons, not the app's logic)
    const acao = rh["access-control-allow-origin"];
    if (acao === "*" && !u.pathname.startsWith("/cdn-cgi/") && !seen.has("cors-wild")) {
      seen.add("cors-wild"); add("info", "Wildcard CORS (*)", "API answers any origin — fully replayable from anywhere.", loc);
    } else if (acao && qh.origin && acao === qh.origin && rh["access-control-allow-credentials"] === "true" && !u.pathname.startsWith("/cdn-cgi/") && !seen.has("cors-reflect")) {
      seen.add("cors-reflect");
      const tp = thirdParty(u.origin);
      add(tp ? "info" : "high", "Reflected-origin CORS + credentials",
        tp ? `On third-party ${u.host} — reflects origin with credentials; common for SDK APIs (Firestore, etc). Verify it's intentional.` : "Origin reflected with credentials — cross-origin reads possible.", loc,
        { label: "headers", value: `allow-origin: ${acao}\nallow-credentials: ${rh["access-control-allow-credentials"]}` });
    }

    // plaintext http
    if (u.protocol === "http:" && !seen.has("http")) { seen.add("http"); add("medium", "Plain HTTP traffic", "Cleartext request — interceptable/tamperable.", loc); }

    // Set-Cookie flag analysis — session cookies need all three
    const sc = rh["set-cookie"] || rh["Set-Cookie"];
    if (sc) {
      for (const c of String(sc).split("\n").filter(l => l.includes("="))) {
        const name = String(c).split("=")[0].trim();
        const low = String(c).toLowerCase();
        const sessish = /sess|token|auth|jwt|sid|connect/i.test(name);
        const cev = { label: "Set-Cookie", value: String(c).slice(0, 140) };
        if (!low.includes("httponly") && sessish && !seen.has("ck-httponly")) {
          seen.add("ck-httponly"); add("high", "Session cookie without HttpOnly", `${name} is readable by JS — XSS can steal it.`, loc, cev);
        }
        if (!low.includes("secure") && u.protocol === "https:" && !seen.has("ck-secure")) {
          seen.add("ck-secure"); add("medium", "Cookie without Secure flag", `${name} can travel over plaintext if site ever serves HTTP.`, loc, cev);
        }
        if (!low.includes("samesite") && sessish && !seen.has("ck-samesite")) {
          seen.add("ck-samesite"); add("medium", "Session cookie without SameSite", `${name} defaults to Lax in modern browsers — CSRF posture unclear.`, loc, cev);
        }
      }
    }

    // weak CSP when present (report-only, unsafe-*, wildcards)
    const csp = rh["content-security-policy"], cspro = rh["content-security-policy-report-only"];
    if (cspro && !csp && !seen.has("csp-ro")) {
      seen.add("csp-ro"); add("low", "CSP is report-only", "Policy exists but enforces nothing — violations are logged, not blocked.", loc);
    }
    if (csp && !seen.has("csp-weak")) {
      const bad = [];
      const scriptDir = ((csp.match(/script-src\s+([^;]*)/i) || csp.match(/default-src\s+([^;]*)/i)) || [])[1] || "";
      if (/unsafe-eval/.test(scriptDir)) bad.push("unsafe-eval");
      if (/unsafe-inline/.test(scriptDir) && !/nonce-|sha256-/.test(scriptDir)) bad.push("unsafe-inline");
      if (/script-src[^;]*\*/.test(csp)) bad.push("wildcard script-src");
      if (bad.length) { seen.add("csp-weak"); add("medium", "Weak CSP directives", `Allows ${bad.join(" + ")} — XSS mitigation weakened.`, loc, { label: "CSP", value: csp.slice(0, 200) }); }
    }

    // server/version disclosure
    const powered = rh["x-powered-by"], server = rh["server"];
    if ((powered || (server && /\d/.test(server))) && !seen.has("disclose")) {
      seen.add("disclose"); add("info", "Server/version disclosure", `${powered || server} exposed — fingerprints the stack for CVE targeting.`, loc,
        { label: "header", value: powered ? `x-powered-by: ${powered}` : `server: ${server}` });
    }

    // secrets in URL query (logged, cached, referer-leaked)
    const um = u.search.match(/[?&](token|key|secret|password|passwd|api_?key|access_?token|auth|session|sig|signature|gsessionid)=([^&]{0,80})/i);
    if (um && !seen.has("url-secret")) {
      seen.add("url-secret");
      const tp = thirdParty(u.origin);
      add(tp ? "info" : "medium", "Secret in URL query",
        tp ? `On third-party ${u.host} — service protocols often put session ids in URLs (Firestore gsessionid etc).` : "Query tokens land in logs, history, Referer — move to headers/body.", loc,
        { label: "param", value: `${um[1]}=${um[2]}` });
    }

    // stack traces / debug leakage in response bodies
    if (e.body && !e.base64 && !seen.has("stackleak")) {
      const tm = e.body.slice(0, 20000).match(/(Traceback \(most recent call last\)|at [\w$<>]+\s*\([\w./-]+:\d+:\d+\)|Warning:.*on line \d+|Fatal error.*on line \d+|NullPointerException|System\.Exception|SQLSTATE\[\w+\]|syntax error.*near)/);
      if (tm) {
        seen.add("stackleak");
        const tp = thirdParty(u.origin);
        add(tp ? "low" : "high", "Stack trace / debug output leaked",
          tp ? `In third-party ${u.host} response — not your stack, but worth noting.` : "Response contains framework error internals — paths, queries, versions exposed.", loc,
          { label: "trace", value: tm[0].slice(0, 140) });
      }
    }

    // sensitive endpoints without cache-control: no-store (first-party only —
    // third-party API shape isn't the site's problem)
    if (e.status === 200 && !thirdParty(u.origin) && /\/(me|user|account|profile|session|token|auth|wallet|balance|otp)\b/i.test(u.pathname)
        && !(rh["cache-control"] || "").includes("no-store") && !seen.has("cache-sensitive")) {
      seen.add("cache-sensitive"); add("low", "Sensitive endpoint cacheable", `${u.pathname} returns 200 without Cache-Control: no-store — shared caches may hold it.`, loc);
    }

    // GraphQL endpoint observed
    if (/graphql/i.test(u.pathname) && !seen.has("graphql")) {
      seen.add("graphql"); add("info", "GraphQL endpoint", "Try introspection query — schema exposure is the first check.", loc);
    }

    // auth credentials replayed to third-party origins (token leakage)
    if (qh.authorization && pageOrigin && u.origin !== pageOrigin && !seen.has("xorigin-auth")) {
      seen.add("xorigin-auth"); add("high", "Auth header sent cross-origin", `Authorization header to ${u.origin} — token leaks to third party.`, loc,
        { label: "header", value: `authorization: ${qh.authorization.slice(0, 80)}` });
    }

    // rate-limit posture: observe headers on auth/login-ish calls
    if (!thirdParty(u.origin) && /\/(login|auth|otp|verify|challenge|register)\b/i.test(u.pathname) && !seen.has("ratelimit-info")) {
      seen.add("ratelimit-info");
      const rl = ["ratelimit-remaining", "x-ratelimit-remaining", "retry-after"].some(h => rh[h] !== undefined);
      if (!rl) add("info", "No rate-limit headers on auth endpoint", `${u.pathname} shows no ratelimit headers — check for brute-force caps in a probe run.`, loc);
    }

    // websocket upgrade observed (channel auth review)
    if ((qh.upgrade === "websocket" || u.protocol === "wss:") && !seen.has("ws")) {
      seen.add("ws"); add("info", "WebSocket channel in use", "Check: is the WS auth'd per-message or only at handshake? Message-level auth is the common gap.", loc);
    }

    // sensitive body fields
    const blob = (e.postData || "") + "\n" + (e.base64 ? "" : (e.body || ""));
    const pm = e.postData && e.postData.match(/"?(password|passwd|pwd)"?\s*[:=]\s*"?([^"&,\s}]{0,60})/i);
    if (pm && !seen.has("creds")) {
      seen.add("creds"); add("high", "Plaintext credentials in request body", "Password sent in POST body — replayable once captured.", loc,
        { label: "field", value: `${pm[1]}: ${pm[2]}` });
    }
    const sm = e.body && !e.base64 && e.body.match(/"(token|secret|api_?key|password)"\s*:\s*"([^"]{0,80})/i);
    const cfb = e.body ? e.body.indexOf("data-cf-beacon") : -1;
    const cfBeacon = sm && cfb >= 0 && e.body.substr(cfb, 600).includes(sm[2]);
    if (sm && !cfBeacon && !seen.has("secret-leak")) {
      seen.add("secret-leak"); add("medium", "Secrets/tokens in response body", "Response contains token/secret-like fields.", loc,
        { label: "field", value: `"${sm[1]}": "${sm[2]}"` });
    }

    // JWTs
    const hay = Object.values(qh).join(" ") + " " + (e.postData || "") + " " + (e.base64 ? "" : (e.body || ""));
    const jwts = hay.match(JWT_RE);
    if (jwts && !seen.has("jwt")) {
      const d = decodeJwt(jwts[0]);
      if (d.header && String(d.header.alg).toLowerCase() === "none") add("critical", "JWT alg=none", "Unsigned JWT accepted/used.", loc, { label: "token", value: jwts[0] });
      seen.add("jwt");
      const exp = d.payload && d.payload.exp ? new Date(d.payload.exp * 1000).toISOString() : "n/a";
      add("info", "JWT auth tokens in use", `alg=${d.header ? d.header.alg : "?"} exp=${exp}. Token is the only auth — replayable.`, loc,
        { label: "token", value: jwts[0] });
    }

    // errors
    if (e.status && e.status >= 500 && !seen.has("5xx")) { seen.add("5xx"); add("low", "Server 5xx observed", `Status ${e.status} — possible error oracle.`, loc); }
  }
  return findings.sort((a, b) => ({ critical: 0, high: 1, medium: 2, low: 3, info: 4 }[a.sev] - { critical: 0, high: 1, medium: 2, low: 3, info: 4 }[b.sev]));
}

function getEntries(tabId) {
  const s = sessions.get(tabId);
  if (!s) return [];
  return s.order.map(id => s.requests.get(id)).filter(Boolean);
}

// ---------------- report ----------------

function buildReport(tabId, tabUrl, tabTitle) {
  const s = sessions.get(tabId);
  const entries = getEntries(tabId);
  const findings = audit(entries);
  const hosts = {};
  for (const e of entries) {
    try {
      const u = new URL(e.url);
      const key = u.origin;
      hosts[key] = hosts[key] || [];
      hosts[key].push(e);
    } catch {}
  }

  const apiRows = [];
  const seenEp = new Set();
  for (const e of entries) {
    try {
      const u = new URL(e.url);
      if (e.type === "Document" || u.origin === new URL(tabUrl || "https://x").origin && !/\.(js|css|png|jpe?g|svg|woff2?|ico|webp|gif)(\?|$)/i.test(u.pathname) || e.type === "XHR" || e.type === "Fetch") {
        const k = e.method + " " + u.origin + u.pathname;
        if (!seenEp.has(k) && (e.type === "XHR" || e.type === "Fetch" || /api|login|config|user|game|auth/i.test(u.pathname))) {
          seenEp.add(k);
          apiRows.push(`| \`${e.method}\` | \`${u.pathname}\` | ${u.host} | ${e.status ?? "…"} |`);
        }
      }
    } catch {}
  }

  const sevEmoji = { critical: "🔴", high: "🟠", medium: "🟡", low: "🔵", info: "⚪" };
  const lines = [];
  lines.push(`# RECON.md · Reverse-Engineering Audit`);
  lines.push("");
  lines.push(`**Target:** ${tabUrl || "(unknown)"}`);
  if (tabTitle) lines.push(`**Page:** ${tabTitle}`);
  lines.push(`**Generated:** ${new Date().toISOString()}`);
  lines.push(`**Tool:** Recon MD v${chrome.runtime.getManifest().version} (DevTools network capture)`);
  lines.push(`**Requests captured:** ${entries.length} across ${Object.keys(hosts).length} origins`);
  lines.push("");
  lines.push("## Goal");
  lines.push("You are working against this target. Use the endpoint inventory and findings below to drive replay, automation, or further probing. Verify each finding before acting on it.");
  lines.push("");
  lines.push("## Findings");
  if (!findings.length) lines.push("- No findings.");
  for (const f of findings) lines.push(`- ${sevEmoji[f.sev] || ""} **[${f.sev.toUpperCase()}] ${f.title}** — ${f.detail} (${f.where})`);
  lines.push("");
  lines.push("## Endpoint inventory (API-ish traffic)");
  if (apiRows.length) {
    lines.push("| Method | Path | Host | Status |", "|---|---|---|---|", ...apiRows);
  } else lines.push("- None detected.");
  lines.push("");
  lines.push("## Origins");
  for (const h in hosts) lines.push(`- \`${h}\` — ${hosts[h].length} requests`);
  lines.push("");
  lines.push("## Verification");
  lines.push("- Replay listed endpoints with the captured headers/token to confirm reachability.");
  lines.push("- Confirm each finding manually before reporting or exploiting.");
  return lines.join("\n");
}

// ---------------- messaging ----------------

const panelPorts = new Map(); // tabId -> port
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "recon-panel") return;
  let tabId = null;
  port.onMessage.addListener(async (msg) => {
    tabId = msg.tabId;
    panelPorts.set(tabId, port);
    if (msg.cmd === "start") attach(tabId);
    else if (msg.cmd === "stop") detach(tabId);
    else if (msg.cmd === "clear") { const s = sess(tabId); s.requests.clear(); s.order = []; broadcast(tabId); queuePush(tabId, true, 0); }
    else if (msg.cmd === "get") broadcast(tabId);
    else if (msg.cmd === "report") {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      sendToPanel(tabId, { type: "report", markdown: buildReport(tabId, tab && tab.url, tab && tab.title) });
    }
  });
  port.onDisconnect.addListener(() => { if (tabId) panelPorts.delete(tabId); });
});

function sendToPanel(tabId, msg) {
  const p = panelPorts.get(tabId);
  if (p) { try { p.postMessage(msg); } catch (_) {} }
}

function broadcast(tabId) {
  const s = sessions.get(tabId);
  sendToPanel(tabId, {
    type: "state",
    attached: s ? s.attached : false,
    startedAt: s ? s.startedAt : null,
    requests: getEntries(tabId).map(e => ({
      id: e.id, url: e.url, method: e.method, type: e.type, status: e.status,
      mimeType: e.mimeType, ts: e.ts,
      hasBody: !!e.body, hasPost: !!e.postData, bodyError: e.bodyError,
    })),
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.cmd === "popup-state") {
    (async () => {
      const s = sessions.get(msg.tabId);
      const base = { attached: !!(s && s.attached), hasDesign: !!(s && s.designAt) };
      let c = _srv.get(msg.tabId);
      if (!c || Date.now() - c.t > 4000) { await refreshServer(msg.tabId); c = _srv.get(msg.tabId); }
      if (c) return sendResponse({ ok: true, ...base, remote: true, count: c.count, findings: c.findings });
      sendResponse({ ok: true, ...base, count: s ? s.order.length : 0, findings: s ? audit(getEntries(msg.tabId)) : [] });
    })();
    return true;
  }
  if (msg.cmd === "popup-start") { attach(msg.tabId).then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: e.message })); return true; }
  if (msg.cmd === "popup-shot") {
    screenshot(msg.tabId).then(n => sendResponse({ ok: true, name: n })).catch(e => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.cmd === "popup-stop") { detach(msg.tabId).then(() => sendResponse({ ok: true })).catch(e => sendResponse({ ok: false, error: e.message })); return true; }
  if (msg.cmd === "popup-open") {
    skey(msg.tabId).then(k => chrome.tabs.create({ url: `${DASH}${msg.path || "/"}?tabId=${k}` }))
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.cmd === "popup-clear") {
    const s = sess(msg.tabId); s.requests.clear(); s.order = []; s.designAt = 0;
    _srv.delete(msg.tabId); // drop stale totals so they can't flash back
    broadcast(msg.tabId); queuePush(msg.tabId, true, 0);
    setTimeout(() => refreshServer(msg.tabId), 1500); // re-sync once ingest lands
    return sendResponse({ ok: true });
  }
  if (msg.cmd === "popup-recent") {
    (async () => {
      let c = _srv.get(msg.tabId);
      if (!c) { await refreshServer(msg.tabId); c = _srv.get(msg.tabId); }
      const recent = c ? c.recent : getEntries(msg.tabId).slice(-12).reverse().map(e => ({ method: e.method, url: e.url }));
      sendResponse({ ok: true, recent });
    })();
    return true;
  }
  if (msg.cmd === "popup-report") {
    chrome.tabs.get(msg.tabId).then(tab =>
      sendResponse({ ok: true, markdown: buildReport(msg.tabId, tab && tab.url, tab && tab.title) })
    ).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (msg.cmd === "detail") {
    const s = sessions.get(msg.tabId);
    const e = s && s.requests.get(msg.id);
    if (!e) return sendResponse({ ok: false });
    sendResponse({
      ok: true,
      detail: {
        url: e.url, method: e.method, status: e.status, type: e.type,
        reqHeaders: e.reqHeaders, respHeaders: e.respHeaders,
        postData: e.postData, body: e.body, base64: e.base64, mimeType: e.mimeType,
        bodyError: e.bodyError,
      },
    });
    return true;
  }
  if (msg.cmd === "audit") {
    sendResponse({ ok: true, findings: audit(getEntries(msg.tabId)) });
    return true;
  }
});
