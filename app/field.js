// AirLogic Field Entry: works offline. Data is cached on the phone; values entered
// offline are queued and sent to Supabase when the phone is back online.
(function () {
  "use strict";
  const cfg = window.AIRLOGIC_CONFIG || {};
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const page = document.getElementById("page");
  const nav = document.getElementById("nav");
  const saveBar = document.getElementById("savebar");
  const syncEl = document.getElementById("sync");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- local storage (IndexedDB) ----------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("airlogic-field", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("outbox", { keyPath: "id" }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function kvGet(k) {
    const d = await idb();
    return new Promise((res, rej) => { const q = d.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  async function kvSet(k, v) {
    const d = await idb();
    return new Promise((res, rej) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  async function outPut(item) {
    const d = await idb();
    return new Promise((res, rej) => { const t = d.transaction("outbox", "readwrite"); t.objectStore("outbox").put(item); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  async function outAll() {
    const d = await idb();
    return new Promise((res, rej) => { const q = d.transaction("outbox").objectStore("outbox").getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); });
  }
  async function outDel(id) {
    const d = await idb();
    return new Promise((res, rej) => { const t = d.transaction("outbox", "readwrite"); t.objectStore("outbox").delete(id); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }

  // ---------- server -> phone ----------
  async function downloadAll() {
    const { data: visits, error } = await sb.from("service_visits")
      .select("id,reference,visit_date,state,sublocation,technician_name,clients(name)")
      .order("visit_date", { ascending: false }).limit(60);
    if (error) throw error;
    const out = [];
    for (const v of visits || []) {
      const { data: jobs, error: je } = await sb.from("service_jobs")
        .select("id, equipment(id, name, model, serial_number, install_year, sublocations(name)), checklist_lines(id, phase, key, label, value, section, standard)")
        .eq("visit_id", v.id);
      if (je) throw je;
      out.push({ visit: v, jobs: jobs || [] });
    }
    await kvSet("visits", out);
    await kvSet("cachedAt", new Date().toISOString());
    return out;
  }
  async function cachedVisits() { return (await kvGet("visits")) || []; }

  // ---------- phone -> server ----------
  async function sendQueue() {
    if (!navigator.onLine) return;
    const items = await outAll();
    for (const it of items) {
      const { error } = await sb.from("checklist_lines").update({ value: it.value }).eq("id", it.id);
      if (error) break;
      await outDel(it.id);
    }
    await showStatus();
  }
  async function showStatus() {
    const waiting = (await outAll()).length;
    if (!navigator.onLine) { syncEl.className = "sync wait"; syncEl.textContent = waiting ? `Offline · ${waiting} to sync` : "Offline"; return; }
    if (waiting) { syncEl.className = "sync wait"; syncEl.textContent = `${waiting} to sync`; }
    else { syncEl.className = "sync ok"; syncEl.textContent = "Synced"; }
  }

  // ---------- helpers ----------
  const jobDone = (j) => (j.checklist_lines || []).length > 0 && (j.checklist_lines || []).every((c) => c.value != null);
  const doneCount = (x) => x.jobs.filter(jobDone).length;
  let st = { tab: "visit", visit: null, unit: null, equip: null, histSection: null, site: 0, unitsScrollTop: 0 };

  async function fetchUnitHistory(equipmentId) {
    if (!navigator.onLine) return null;
    const { data, error } = await sb.from("service_jobs")
      .select("id, service_visits(reference, visit_date, technician_name), reading_lines(value, is_out_of_range, measurement_fields(id, name, unit, standard, section, sequence))")
      .eq("equipment_id", equipmentId)
      .order("visit_date", { foreignTable: "service_visits", ascending: false })
      .limit(6);
    if (error) return [];
    return (data || []).filter((j) => (j.reading_lines || []).length > 0);
  }

  function buildSites(visits) {
    const siteMap = new Map();
    visits.forEach((x, vi) => {
      const clientName = x.visit.clients?.name || "Unknown";
      if (!siteMap.has(clientName)) siteMap.set(clientName, { name: clientName, location: x.visit.sublocation || "", equips: new Map() });
      const site = siteMap.get(clientName);
      x.jobs.forEach((j, ji) => {
        const eid = j.equipment?.id;
        if (!eid || site.equips.has(eid)) return;
        site.equips.set(eid, { j, vi, ji });
      });
    });
    return [...siteMap.values()].map(s => {
      const abbr = s.name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).map(w => w[0].toUpperCase()).join("").slice(0, 3);
      const subMap = new Map();
      for (const item of s.equips.values()) {
        const sub = item.j.equipment?.sublocations?.name || "Unassigned";
        if (!subMap.has(sub)) subMap.set(sub, []);
        subMap.get(sub).push(item);
      }
      return { name: s.name, location: s.location, abbr, subMap, count: s.equips.size };
    });
  }

  function renderHistoryTable(histJobs, activeSection) {
    if (!histJobs) return `<div class="notice">Reading history needs internet connection.</div>`;
    if (!histJobs.length) return `<div class="notice">No reading history for this unit yet.</div>`;
    const SECTION_ORDER = ["Outdoor ON", "Outdoor OFF", "Indoor", "Lines"];
    const rawSections = [...new Set(histJobs.flatMap((j) => (j.reading_lines || []).map((r) => r.measurement_fields?.section)).filter(Boolean))];
    const allSections = [...rawSections].sort((a, b) => {
      const ai = SECTION_ORDER.indexOf(a), bi = SECTION_ORDER.indexOf(b);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
    const section = activeSection || allSections[0] || "";
    const cols = histJobs.map((j) => ({
      date: j.service_visits?.visit_date || "",
      tech: j.service_visits?.technician_name || "",
      readings: (j.reading_lines || []).filter((r) => r.measurement_fields?.section === section)
    })).filter((c) => c.readings.length > 0);
    const fieldMap = new Map();
    histJobs.forEach((j) => (j.reading_lines || []).filter((r) => r.measurement_fields?.section === section).forEach((r) => {
      if (r.measurement_fields?.id && !fieldMap.has(r.measurement_fields.id)) fieldMap.set(r.measurement_fields.id, r.measurement_fields);
    }));
    const fields = [...fieldMap.values()].sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
    const fmtDate = (d) => { const dt = new Date(d); return `${dt.toLocaleString("en", { month: "short" })} ${dt.getDate()} '${String(dt.getFullYear()).slice(2)}`; };
    const fmtDay = (d) => { const dt = new Date(d); return dt.toLocaleString("en", { weekday: "short" }); };
    const dateHeaders = cols.map((c) => `<th>${esc(fmtDate(c.date))}<br><span class="hist-day">${esc(fmtDay(c.date))}</span><br><span class="hist-tech">${esc(c.tech)}</span></th>`).join("");
    const isNumericVal = (v) => /^-?\d+(\.\d+)?$/.test((v || "").trim());
    const isNormalVal = (v, std) => {
      const lv = (v || "").toLowerCase().trim();
      return lv === "normal" || lv === "pass" || lv === "ok" || lv === "good" ||
             (std && lv === std.toLowerCase().trim());
    };
    const rows = fields.map((f) => {
      const cells = cols.map((col) => {
        const r = col.readings.find((x) => x.measurement_fields?.id === f.id);
        if (!r || r.value == null || r.value === "") return `<td class="hist-val">—</td>`;
        const v = r.value;
        if (isNormalVal(v, f.standard) && !r.is_out_of_range) {
          return `<td class="hist-val hist-ok hist-check">✓</td>`;
        }
        if (r.is_out_of_range) {
          return `<td class="hist-val hist-bad"><span class="hist-warn">⚠</span><br><small class="hist-finding">${esc(v)}</small></td>`;
        }
        if (isNumericVal(v)) {
          return `<td class="hist-val hist-ok">${esc(v)}</td>`;
        }
        return `<td class="hist-val hist-ok"><small>${esc(v)}</small></td>`;
      }).join("");
      return `<tr><td class="hist-field"><b>${esc(f.name)}</b>${f.unit ? `<br><small>${esc(f.unit)}</small>` : ""}<br><small class="hist-std">${esc(f.standard) || "—"}</small></td>${cells}</tr>`;
    });
    const tabs = allSections.map((s) => `<button class="sec-tab ${s === section ? "on" : ""}" data-hist-sec="${esc(s)}">${esc(s)}</button>`).join("");
    return `<div class="sec-tabs">${tabs}</div>
      <div class="hist-wrap"><table class="hist-tbl">
        <thead><tr><th class="hist-field-col">Field &amp; Standard</th>${dateHeaders}</tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table></div>`;
  }

  function setNav() {
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === st.tab));
  }

  // ---------- screens ----------
  function visitList(visits) {
    if (!visits.length) return `<div class="notice">No visits downloaded yet. Connect to the internet and tap <b>Download</b>.</div>`;
    return `<div class="title">Visits</div><div class="card">` + visits.map((x, i) => `
      <button class="vrow" data-visit="${i}">
        <div><div class="t">${esc(x.visit.clients?.name)}</div><div class="s">${esc(x.visit.reference)} · ${esc(x.visit.sublocation) || "—"}</div></div>
        <span class="pill ${doneCount(x) === x.jobs.length && x.jobs.length ? "p-done" : "p-pending"}">${doneCount(x)} / ${x.jobs.length}</span>
      </button>`).join("") + `</div>`;
  }

  function visitDetail(visits) {
    const x = visits[st.visit];
    const done = doneCount(x), total = x.jobs.length, pct = total ? Math.round((done / total) * 100) : 0;
    const rooms = new Map();
    x.jobs.forEach((j, i) => { const r = j.equipment?.sublocations?.name || "Unassigned"; if (!rooms.has(r)) rooms.set(r, []); rooms.get(r).push(i); });
    return `<button class="back" data-back-visits>← All visits</button>
      <div class="hd">
        <h1>${esc(x.visit.clients?.name)}</h1>
        <div class="sub">${total} devices · ${esc(x.visit.reference)}</div>
        <div class="prog"><span>${done} / ${total}</span><div class="bar"><span style="width:${pct}%"></span></div></div>
      </div>
      <div class="actions">
        <button class="btn" data-newjob>+ New Service Job</button>
        <button class="btn good" data-closejob>✓ Close Job</button>
      </div>
      <button class="nfc" data-scroll-devices>
        <span class="ic">📱</span>
        <div><b>Tap NFC — Start Device Entry</b><small>Or select device from list below</small></div>
        <span class="chev">›</span>
      </button>
      <div id="devices">
      ${[...rooms.entries()].map(([room, idxs]) => `
        <div class="room">${esc(room)}</div>
        <div class="card">${idxs.map((i) => {
          const j = x.jobs[i];
          const d = jobDone(j);
          return `<button class="dev" data-unit="${i}">
            <div><div class="t">${esc(j.equipment?.name)}</div>
              <div class="s">…${esc(String(j.equipment?.serial_number || "").replace(/^…/, ""))} · ${esc(j.equipment?.model)}${j.equipment?.install_year ? " · " + esc(j.equipment.install_year) : ""}</div></div>
            <span class="pill ${d ? "p-done" : "p-pending"}">${d ? "DONE" : "PENDING"}</span></button>`;
        }).join("")}</div>`).join("")}
      </div>`;
  }

  function unitsView(visits) {
    if (!visits.length) return `<div class="notice">No visits downloaded yet.</div>`;
    const sites = buildSites(visits);
    if (!sites.length) return `<div class="notice">No units found.</div>`;
    const si = Math.min(st.site || 0, sites.length - 1);
    const site = sites[si];
    const switchers = sites.length > 1 ? sites.map((s, i) =>
      `<button class="site-btn${i === si ? " on" : ""}" data-site="${i}">${esc(s.abbr)}</button>`
    ).join("") : "";
    let subRows = "";
    for (const [subName, items] of site.subMap) {
      subRows += `<div class="unit-sub-hd">${esc(subName.toUpperCase())}</div>`;
      subRows += items.map(({ j, vi, ji }) => {
        const eq = j.equipment;
        const serial = String(eq?.serial_number || "").slice(-4);
        const year = eq?.install_year ? ` · ${eq.install_year}` : "";
        return `<button class="unit-row"
          data-equip-id="${esc(eq?.id || "")}"
          data-equip-name="${esc(eq?.name || "")}"
          data-equip-serial="${esc(eq?.serial_number || "")}"
          data-equip-sub="${esc(eq?.sublocations?.name || "")}"
          data-vunit="${vi}:${ji}">
          <div>
            <div class="unit-row-name">${esc(eq?.name)}</div>
            <div class="unit-row-meta">···${esc(serial)} · ${esc(eq?.sublocations?.name || "—")}${esc(year)}</div>
          </div>
          <span class="unit-chev">›</span>
        </button>`;
      }).join("");
    }
    return `<div class="site-hd">
      <div class="site-hd-left">
        <div class="site-hd-name">${esc(site.name)}</div>
        <div class="site-hd-loc">${esc(site.location)} · ${site.count} devices</div>
      </div>
      ${switchers ? `<div class="site-switcher">${switchers}</div>` : ""}
    </div>
    <div class="unit-list">${subRows}</div>`;
  }

  function historyView(visits) {
    const done = [];
    visits.forEach((x, vi) => x.jobs.forEach((j, ji) => { if (jobDone(j)) done.push({ j, vi, ji, x }); }));
    if (!done.length) return `<div class="notice">No completed units yet.</div>`;
    return `<div class="title">Completed units</div><div class="card">${done.map((d) => `<button class="dev" data-vunit="${d.vi}:${d.ji}">
      <div><div class="t">${esc(d.j.equipment?.name)}</div><div class="s">${esc(d.x.visit.clients?.name)} · ${esc(d.x.visit.reference)}</div></div>
      <span class="pill p-done">DONE</span></button>`).join("")}</div>`;
  }

  function unitForm(visits) {
    const x = visits[st.visit];
    const j = x.jobs[st.unit];
    const items = (j.checklist_lines || []).slice().sort((a, b) => (a.phase ?? 0) - (b.phase ?? 0) || String(a.key).localeCompare(String(b.key)));
    const groups = []; items.forEach((c) => { let g = groups.find((y) => y.name === c.section); if (!g) { g = { name: c.section, rows: [] }; groups.push(g); } g.rows.push(c); });
    return `<button class="back" data-back-unit>← ${esc(x.visit.clients?.name)}</button>
      <div class="title">${esc(j.equipment?.name)}</div>
      <div class="sub" style="color:#6b7587;margin:-6px 2px 10px">…${esc(String(j.equipment?.serial_number || "").replace(/^…/, ""))} · ${esc(j.equipment?.sublocations?.name)}</div>
      <div class="card">` + groups.map((g) => `<div class="sec">${esc(g.name)}</div>` +
        g.rows.map((c) => `<div class="item"><label>${esc(c.label)}</label><small>Standard: ${esc(c.standard) || "—"}</small>
          <input data-cid="${esc(c.id)}" value="${esc(c.value ?? "")}" placeholder="${esc(c.standard) || "Enter value"}"></div>`).join("")).join("") +
      `</div><div class="msg" id="msg"></div>`;
  }

  // ---------- loading feedback ----------
  const skeletonHTML = `<div class="skeleton"><div class="skel w40"></div><div class="skel h48"></div><div class="skel"></div><div class="skel w60"></div></div>`;
  // Hides the startup splash once the first screen is ready.
  function hideSplash() {
    const s = document.getElementById("boot-splash");
    if (!s || s.classList.contains("gone")) return;
    s.classList.add("gone");
    setTimeout(() => s.remove(), 300);
  }

  // Disables a button and shows a spinner until the work finishes.
  function busy(el, label = "Working…") {
    if (!el || el.dataset.busy) return () => {};
    const html = el.innerHTML;
    el.dataset.busy = "1"; el.disabled = true; el.classList.add("is-busy");
    el.innerHTML = `<span class="spin"></span>${esc(label)}`;
    return () => {
      delete el.dataset.busy;
      if (!el.isConnected) return;
      el.disabled = false; el.classList.remove("is-busy"); el.innerHTML = html;
    };
  }
  async function withBusy(el, label, fn) {
    const done = busy(el, label);
    try { return await fn(); } finally { done(); }
  }

  // ---------- render ----------
  async function render() {
    const visits = await cachedVisits();
    hideSplash();
    setNav();
    saveBar.hidden = true;
    nav.hidden = false;
    if (st.tab === "units" && st.equip?.id) {
      const eq = st.equip;
      page.innerHTML = `<div class="unit-detail-hd">
        <button class="back" data-back-equip>← Units</button>
        <span class="unit-detail-id">${esc(eq.name)} ···${esc(String(eq.serial || "").slice(-4))}</span>
      </div>
      <div id="hist-content"><div class="notice">Loading readings…</div></div>`;
      page.querySelector("[data-back-equip]").onclick = async () => {
        st.equip = null; st.histSection = null;
        await render();
        page.scrollTop = st.unitsScrollTop || 0;
      };
      fetchUnitHistory(eq.id).then((histJobs) => {
        const content = document.getElementById("hist-content");
        if (!content) return;
        content.innerHTML = renderHistoryTable(histJobs, st.histSection);
        content.querySelectorAll("[data-hist-sec]").forEach((b) => b.onclick = () => {
          st.histSection = b.dataset.histSec;
          content.innerHTML = renderHistoryTable(histJobs, st.histSection);
          content.querySelectorAll("[data-hist-sec]").forEach((x) => x.classList.toggle("on", x.dataset.histSec === st.histSection));
        });
      }).catch(() => { const c = document.getElementById("hist-content"); if (c) c.innerHTML = `<div class="notice">Could not load readings.</div>`; });
      return;
    }
    else if (st.tab === "units") page.innerHTML = unitsView(visits);
    else if (st.tab === "history") page.innerHTML = historyView(visits);
    else if (st.tab === "more") page.innerHTML = `<div class="notice">Add/Delete is coming in the next step.</div>`;
    else if (st.visit != null && st.unit != null && visits[st.visit] && visits[st.visit].jobs[st.unit]) {
      nav.hidden = true; saveBar.hidden = false;
      page.innerHTML = unitForm(visits);
      saveBar.innerHTML = `<button class="btn" data-cancel>Cancel</button><button class="btn teal" id="save">Save inspection</button>`;
      saveBar.querySelector("[data-cancel]").onclick = () => { st.unit = null; render(); };
      document.getElementById("save").onclick = () => withBusy(document.getElementById("save"), "Saving…", () => saveUnit(visits));
      page.querySelector("[data-back-unit]").onclick = () => { st.unit = null; render(); };
      return;
    }
    else if (st.visit != null && visits[st.visit]) page.innerHTML = visitDetail(visits);
    else page.innerHTML = visitList(visits);
    bindPage(visits);
  }

  function bindPage(visits) {
    page.querySelectorAll("[data-visit]").forEach((b) => b.onclick = () => { st.visit = Number(b.dataset.visit); st.unit = null; st.tab = "visit"; render(); });
    page.querySelectorAll("[data-unit]").forEach((b) => b.onclick = () => { st.unit = Number(b.dataset.unit); render(); });
    page.querySelectorAll("[data-vunit]").forEach((b) => b.onclick = () => {
      const [vi, ji] = b.dataset.vunit.split(":").map(Number);
      if (st.tab === "units" && b.dataset.equipId) {
        st.unitsScrollTop = page.scrollTop;
        st.equip = { id: b.dataset.equipId, name: b.dataset.equipName, serial: b.dataset.equipSerial, sub: b.dataset.equipSub };
        st.histSection = null;
      } else {
        st = { tab: "visit", visit: vi, unit: ji, equip: null, histSection: null, site: st.site, unitsScrollTop: st.unitsScrollTop };
      }
      render();
    });
    page.querySelectorAll("[data-site]").forEach((b) => b.onclick = () => {
      st.site = Number(b.dataset.site);
      st.unitsScrollTop = 0;
      render();
    });
    const back = page.querySelector("[data-back-visits]");
    if (back) back.onclick = () => { st.visit = null; render(); };
    const scroll = page.querySelector("[data-scroll-devices]");
    if (scroll) scroll.onclick = () => { const d = document.getElementById("devices"); if (d) d.scrollIntoView({ behavior: "smooth" }); };
    const nj = page.querySelector("[data-newjob]");
    if (nj) nj.onclick = () => alert("New service job is coming in the next step.");
    const cj = page.querySelector("[data-closejob]");
    if (cj) cj.onclick = () => closeJob(visits);
  }

  async function closeJob(visits) {
    const x = visits[st.visit];
    if (doneCount(x) < x.jobs.length) { alert(`${x.jobs.length - doneCount(x)} device(s) still pending.`); return; }
    if (!navigator.onLine) { alert("Connect to the internet to close the job."); return; }
    if (!confirm("Close this job and send it for review?")) return;
    const { error } = await withBusy(document.querySelector("[data-closejob]"), "Closing…", () => sb.from("service_visits").update({ state: "review" }).eq("id", x.visit.id));
    if (error) { alert(error.message); return; }
    x.visit.state = "review";
    await kvSet("visits", visits);
    alert("Job sent for review.");
    render();
  }

  async function saveUnit(visits) {
    const msg = document.getElementById("msg");
    const x = visits[st.visit];
    const j = x.jobs[st.unit];
    let changed = 0;
    for (const el of document.querySelectorAll("[data-cid]")) {
      const id = el.dataset.cid;
      const val = el.value.trim() || null;
      const row = (j.checklist_lines || []).find((c) => String(c.id) === id);
      if (!row || (row.value ?? null) === val) continue;
      row.value = val;
      await outPut({ id, value: val });
      changed++;
    }
    await kvSet("visits", visits);
    await sendQueue();
    if (!changed) { msg.style.color = "#6b7587"; msg.textContent = "No changes to save."; return; }
    msg.style.color = "#1a7f4b";
    msg.textContent = navigator.onLine ? "Inspection saved" : "Saved on this phone. It will sync when you're online.";
    await showStatus();
  }

  // ---------- sign in and start ----------
  function loginView() {
    hideSplash();
    nav.hidden = true; saveBar.hidden = true;
    page.innerHTML = `<div class="login card"><div class="title">Sign in</div>
      <label>Email</label><input id="em" type="email" autocomplete="username">
      <label>Password</label><input id="pw" type="password" autocomplete="current-password">
      <button class="btn teal" id="go" style="width:100%;margin-top:14px">Sign in</button>
      <div class="msg" id="lm"></div></div>`;
    document.getElementById("go").onclick = async () => {
      const { error } = await withBusy(document.getElementById("go"), "Signing in…", () => sb.auth.signInWithPassword({ email: document.getElementById("em").value.trim(), password: document.getElementById("pw").value }));
      if (error) { document.getElementById("lm").textContent = error.message; return; }
      start();
    };
  }

  async function downloadNow() {
    if (!navigator.onLine) { alert("Connect to the internet to download."); return; }
    syncEl.className = "sync wait"; syncEl.textContent = "Downloading…";
    await withBusy(document.getElementById("dl"), "Syncing…", async () => {
      try { await downloadAll(); await sendQueue(); } catch (e) { syncEl.className = "sync wait"; syncEl.textContent = "Download failed"; }
    });
    await showStatus();
    render();
  }

  async function start() {
    page.innerHTML = skeletonHTML;
    setTimeout(hideSplash, 8000);
    const { data: { session } } = await sb.auth.getSession();
    const cached = await cachedVisits();
    if (!session && navigator.onLine) return loginView();
    if (!session && !cached.length) { page.innerHTML = `<div class="notice">Connect to the internet once and sign in to download the visits. After that the app works offline.</div>`; return; }
    if (navigator.onLine && session) { try { await downloadAll(); } catch (e) { /* keep the cached copy */ } }
    await sendQueue();
    await showStatus();
    render();
  }

  nav.querySelectorAll("button").forEach((b) => b.onclick = () => { st.tab = b.dataset.tab; st.unit = null; if (st.tab !== "visit") st.visit = null; render(); });
  document.getElementById("dl").onclick = downloadNow;
  window.addEventListener("online", async () => { await sendQueue(); await showStatus(); });
  window.addEventListener("offline", showStatus);

  start();
})();
