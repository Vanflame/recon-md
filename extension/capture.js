const id = new URLSearchParams(location.search).get("id");
const dl = (dataUrl, name) => { const a = document.createElement("a"); a.href = dataUrl; a.download = name; a.click(); };

chrome.storage.local.get("recon_shot_" + id).then(r => {
  const s = r["recon_shot_" + id];
  const m = document.getElementById("m");
  if (!s || !s.img || typeof s.img !== "string" || !s.img.startsWith("data:image/")) {
    m.innerHTML = '<div class="err">Capture not found — it may have been evicted (only the last few are kept).</div>';
    return;
  }
  document.getElementById("u").textContent = s.url || "";
  document.title = "Recon MD — " + (s.title || s.url || "Capture");
  const name = "recon-" + (s.url ? new URL(s.url).host : "capture");

  const img = document.createElement("img");
  img.src = s.img; img.alt = s.title || "capture";
  img.title = "Click to view at native resolution";
  img.onclick = () => m.classList.toggle("zoom");
  const pdfEl = document.createElement("iframe");
  pdfEl.src = s.pdf || "";
  const show = t => {
    m.innerHTML = "";
    m.appendChild(t === "pdf" ? pdfEl : img);
    document.querySelectorAll(".tab").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  };
  show("png");
  document.querySelectorAll(".tab").forEach(b => b.onclick = () => show(b.dataset.t));

  document.getElementById("dl").onclick = () => dl(s.img, name + ".jpg");
  if (s.pdf) {
    document.getElementById("tabpdf").style.display = "";
    const b = document.getElementById("dlpdf");
    b.style.display = "";
    b.onclick = () => dl(s.pdf, name + ".pdf");
  }
});
