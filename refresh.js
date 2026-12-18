/* Data refresh for the SPORE-BANKS-REGRESSION pages.
 *
 * Adds an "Update data" button (#refreshBtn) and a status line (#updated).
 *  - Click with a GitHub token saved in this browser: starts the "Update price data"
 *    Action, waits for it to finish, then loads the new prices and redraws everything.
 *  - Click without a token: loads the newest prices already in the repo and redraws.
 *  - While a page is open it checks every 5 minutes for new data (e.g. after the
 *    17:35 SGT weekday run) and redraws by itself.
 * The token never leaves this browser except to api.github.com.
 *
 * A page uses it with:  DataRefresh.init(async base => { ...load base + "D05.json" etc and redraw... });
 */
(function () {
  "use strict";
  const DEF_OWNER = "LSCAI-dev", DEF_REPO = "SPORE-BANKS-REGRESSION", WORKFLOW = "update-data.yml";
  const TOKEN_KEY = "ghActionsToken", POLL_MS = 5 * 60 * 1000;
  const host = location.hostname.match(/^([^.]+)\.github\.io$/i);
  const OWNER = host ? host[1] : DEF_OWNER;
  const REPO = host ? (location.pathname.split("/")[1] || DEF_REPO) : DEF_REPO;
  const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
  const $ = id => document.getElementById(id);
  let reload = null, lastStamp = null, busy = false;

  // ── small helpers ──
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
  const setToken = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} };
  function sgt(utc) {            // "2026-12-17 09:41" (UTC) → "17 Dec 2026, 5:41 PM SGT"
    const d = new Date(utc.replace(" ", "T") + ":00Z"); if (isNaN(d)) return utc + " UTC";
    return d.toLocaleString("en-SG", { timeZone: "Asia/Singapore", day: "numeric", month: "short", year: "numeric",
      hour: "numeric", minute: "2-digit", hour12: true }) + " SGT";
  }
  function status(text, cls) { const s = $("refreshStatus"); if (s) { s.textContent = text || ""; s.className = cls || ""; } }
  function spin(on) { const b = $("refreshBtn"); if (b) { b.classList.toggle("spin", on); b.disabled = on; } }
  async function gh(path, opt = {}) {
    const h = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    const t = getToken(); if (t) h.Authorization = "Bearer " + t;
    const r = await fetch(API + path, { ...opt, headers: { ...h, ...(opt.headers || {}) }, cache: "no-store" });
    if (!r.ok && r.status !== 204) { const e = new Error("GitHub " + r.status); e.status = r.status; throw e; }
    return r.status === 204 ? null : r.json();
  }

  // ── meta.json → label ──
  async function readMeta(base) {
    const r = await fetch(base + "meta.json" + (base === "data/" ? "?t=" + Date.now() : ""), { cache: "no-store" });
    if (!r.ok) throw new Error("meta " + r.status);
    return r.json();
  }
  function showMeta(m) {
    const el = $("updated"); if (!el || !m) return;
    const last = Object.values(m.symbols || {}).map(s => s.last).sort().pop();
    el.textContent = "Prices updated " + sgt(m.updated_utc) + (last ? " · last bar " + last : "");
  }

  // ── load + redraw ──
  async function loadFrom(base) {
    const m = await readMeta(base).catch(() => null);
    await reload(base);
    if (m) { lastStamp = m.updated_utc; showMeta(m); }
    return m;
  }
  // Newest committed data, read straight from the repo at the latest commit (avoids the 1–2 min Pages delay and caches).
  async function loadLatestCommit() {
    try {
      const c = await gh("/commits/main");
      return await loadFrom(`https://raw.githubusercontent.com/${OWNER}/${REPO}/${c.sha}/data/`);
    } catch (e) { return loadFrom("data/"); }
  }

  // ── run the Action and wait for it ──
  async function runAction() {
    const t0 = Date.now();
    status("Starting the update on GitHub…");
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }),
      headers: { "Content-Type": "application/json" } });
    let run = null;
    for (let i = 0; i < 120; i++) {              // up to ~6 minutes
      await sleep(i < 4 ? 2500 : 3000);
      const j = await gh(`/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=5`);
      run = (j.workflow_runs || []).find(r => Date.parse(r.created_at) >= t0 - 60000) || run;
      if (!run) { status("Waiting for GitHub to start the update…"); continue; }
      if (run.status !== "completed") {
        status(`Downloading prices on GitHub… ${Math.round((Date.now() - t0) / 1000)}s`);
        run = await gh(`/actions/runs/${run.id}`);
        if (run.status !== "completed") continue;
      }
      if (run.conclusion !== "success") throw new Error("The update run ended: " + run.conclusion);
      return;
    }
    throw new Error("The update is taking longer than usual. The page will pick up the data when it lands.");
  }

  async function onClick() {
    if (busy) return;
    if (!getToken()) { togglePanel(true); return; }
    busy = true; spin(true);
    try {
      await runAction();
      status("Loading new prices…");
      const m = await loadLatestCommit();
      status("Updated " + (m ? sgt(m.updated_utc) : ""), "ok");
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) {
        status("GitHub refused the token (" + e.status + "). Check it in the ⚙ settings.", "bad"); togglePanel(true);
      } else status(e.message, "bad");
    } finally { busy = false; spin(false); }
  }
  async function reloadOnly() {
    if (busy) return; busy = true; spin(true); status("Loading latest prices…");
    try { const m = await loadLatestCommit(); status("Loaded data from " + (m ? sgt(m.updated_utc) : "repo"), "ok"); }
    catch (e) { status("Could not load data: " + e.message, "bad"); }
    finally { busy = false; spin(false); }
  }

  // ── settings panel ──
  function togglePanel(open) {
    const p = $("refreshPanel"); if (!p) return;
    p.hidden = open === undefined ? !p.hidden : !open;
    $("tokenIn").value = ""; $("tokenState").textContent = getToken() ? "A token is saved in this browser." : "No token saved yet.";
  }
  function buildUI() {
    const css = document.createElement("style");
    css.textContent = `
      #refreshBtn{background:#0b0f14;color:var(--text,#d7dde4);border:1px solid var(--line,#26303b);border-radius:6px;padding:5px 11px;cursor:pointer;font-size:13px;display:inline-flex;gap:6px;align-items:center}
      #refreshBtn:hover{border-color:var(--accent,#f5a623)} #refreshBtn:disabled{opacity:.7;cursor:wait}
      #refreshBtn .ic{display:inline-block} #refreshBtn.spin .ic{animation:rfspin 1s linear infinite}
      @keyframes rfspin{to{transform:rotate(360deg)}}
      #refreshCfg{background:none;border:0;color:var(--muted,#8693a1);cursor:pointer;font-size:14px;padding:2px 4px}
      #refreshStatus{font-size:12px;color:var(--muted,#8693a1)} #refreshStatus.ok{color:var(--up,#26a69a)} #refreshStatus.bad{color:var(--down,#ef5350)}
      #refreshPanel{position:fixed;right:14px;top:56px;z-index:50;width:min(420px,calc(100vw - 28px));background:var(--panel,#161c23);border:1px solid var(--line,#26303b);border-radius:8px;padding:12px 14px;font-size:12.5px;box-shadow:0 8px 30px rgba(0,0,0,.5)}
      #refreshPanel h3{margin:0 0 6px;font-size:14px} #refreshPanel p{margin:6px 0;color:var(--muted,#8693a1)}
      #refreshPanel input{width:100%;background:#0b0f14;color:var(--text,#d7dde4);border:1px solid var(--line,#26303b);border-radius:4px;padding:5px 7px;font-size:12.5px}
      #refreshPanel .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
      #refreshPanel button{background:#0b0f14;color:var(--text,#d7dde4);border:1px solid var(--line,#26303b);border-radius:5px;padding:5px 10px;cursor:pointer;font-size:12.5px}
      #refreshPanel button.pri{background:var(--accent,#f5a623);color:#111;border-color:var(--accent,#f5a623);font-weight:600}`;
    document.head.appendChild(css);
    const slot = $("refreshSlot"); if (!slot) return;
    slot.innerHTML = `<button id="refreshBtn" title="Download the latest prices and redraw all charts and tables"><span class="ic">⟳</span>Update data</button>` +
      `<button id="refreshCfg" title="Update settings">⚙</button><span id="refreshStatus"></span>`;
    const p = document.createElement("div"); p.id = "refreshPanel"; p.hidden = true;
    p.innerHTML = `<h3>Update data</h3>
      <p>Prices update by themselves every weekday at <b>5:35 PM Singapore time</b>. To download fresh prices on demand,
      this button starts the same GitHub Action. That needs a GitHub token, saved only in this browser.</p>
      <p><b>Make the token:</b> GitHub → Settings → Developer settings → Fine-grained tokens → Generate.
      Repository access: <i>Only select repositories</i> → ${REPO}. Permissions: <i>Actions → Read and write</i>. Copy the token here.</p>
      <input id="tokenIn" type="password" placeholder="github_pat_…" autocomplete="off">
      <p id="tokenState"></p>
      <div class="row"><button class="pri" id="tokenSave">Save &amp; update now</button><button id="tokenClear">Remove token</button>
      <button id="reloadOnly">Just reload latest data</button><button id="panelClose">Close</button></div>
      <p>No token? <a href="https://github.com/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}" target="_blank" rel="noopener">Run the update on GitHub</a>
      (Run workflow), wait ~1 minute, then use <i>Just reload latest data</i>.</p>`;
    document.body.appendChild(p);
    $("refreshBtn").onclick = onClick;
    $("refreshCfg").onclick = () => togglePanel();
    $("panelClose").onclick = () => togglePanel(false);
    $("reloadOnly").onclick = () => { togglePanel(false); reloadOnly(); };
    $("tokenClear").onclick = () => { setToken(""); togglePanel(true); status("Token removed."); };
    $("tokenSave").onclick = () => { const v = $("tokenIn").value.trim(); if (v) setToken(v);
      if (!getToken()) { $("tokenState").textContent = "Paste a token first."; return; } togglePanel(false); onClick(); };
  }

  // ── auto-pick-up of the scheduled update while the page is open ──
  async function check() {
    if (busy || document.hidden) return;
    try {
      const m = await readMeta("data/");
      if (lastStamp && m.updated_utc !== lastStamp) { busy = true; await loadFrom("data/"); status("New prices loaded " + sgt(m.updated_utc), "ok"); }
      else if (!lastStamp) { lastStamp = m.updated_utc; showMeta(m); }
    } catch (e) {} finally { busy = false; }
  }

  window.DataRefresh = {
    init(fn) {
      reload = fn; buildUI();
      readMeta("data/").then(m => { lastStamp = m.updated_utc; showMeta(m); }).catch(() => {});
      setInterval(check, POLL_MS);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    }
  };
})();
