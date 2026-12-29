// AirLogic Field Entry: works offline. Data is cached on the phone; values entered
// offline are queued and sent to Supabase when the phone is back online.
(function () {
  "use strict";
  const cfg = window.AIRLOGIC_CONFIG || {};
  // The phone app keeps its own sign-in (its own storage key), separate from the website, even in the same browser.
  // The sign-in is kept in two places on the phone (localStorage and the app's IndexedDB), so a refresh, a hard refresh
  // (Ctrl+Shift+R, F5) or a browser clean-up of one of them never signs the phone out. Only "Sign out" removes it.
  const AUTH_KEY = "airlogic-phone-auth";
  const authStore = {
    async getItem(k) {
      await Promise.resolve();                       // wait until the rest of this file has loaded
      let v = null; try { v = localStorage.getItem(k); } catch (e) { /* blocked */ }
      if (v) { try { if ((await kvGet("auth:" + k)) !== v) await kvSet("auth:" + k, v); } catch (e) { /* ignore */ } return v; }
      try { v = (await kvGet("auth:" + k)) || null; } catch (e) { v = null; }
      if (v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }   // put it back
      return v;
    },
    async setItem(k, v) { await Promise.resolve(); try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } try { await kvSet("auth:" + k, v); } catch (e) { /* ignore */ } },
    async removeItem(k) { await Promise.resolve(); try { localStorage.removeItem(k); } catch (e) { /* ignore */ } try { await kvDel("auth:" + k); } catch (e) { /* ignore */ } },
  };
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { storageKey: AUTH_KEY, storage: authStore, persistSession: true, autoRefreshToken: true } });
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ignore */ }   // ask the browser not to clear this app's data
  // Sign out this phone only. The default would end this account's sessions on every device and on the website.
  const signOutHere = () => sb.auth.signOut({ scope: "local" });
  const page = document.getElementById("page");
  const nav = document.getElementById("nav");
  const saveBar = document.getElementById("savebar");
  const syncEl = document.getElementById("sync");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- local storage (IndexedDB) ----------
  let dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open("airlogic-field-v12", 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv");
        if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "id" });   // old versions of the app
        if (!d.objectStoreNames.contains("ops")) d.createObjectStore("ops", { keyPath: "opId" });       // changes waiting to be sent
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    });
    return dbp;
  }
  const tx = (name, mode, fn) => idb().then((d) => new Promise((res, rej) => {
    const t = d.transaction(name, mode); let out;
    const q = fn(t.objectStore(name));
    if (q) q.onsuccess = () => { out = q.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
  const kvGet = (k) => tx("kv", "readonly", (s) => s.get(k));
  const kvSet = (k, v) => tx("kv", "readwrite", (s) => { s.put(v, k); });
  const kvDel = (k) => tx("kv", "readwrite", (s) => { s.delete(k); });
  const outAll = () => tx("outbox", "readonly", (s) => s.getAll()).then((r) => r || []);
  const outDel = (id) => tx("outbox", "readwrite", (s) => { s.delete(id); });
  const store = {
    kvGet, kvSet,
    opsAll: () => tx("ops", "readonly", (s) => s.getAll()).then((r) => r || []),
    opPut: (o) => tx("ops", "readwrite", (s) => { s.put(o); }),
    opDel: (id) => tx("ops", "readwrite", (s) => { s.delete(id); }),
    clearAll: () => idb().then((d) => new Promise((res, rej) => {
      const t = d.transaction(["kv", "ops", "outbox"], "readwrite");
      ["kv", "ops", "outbox"].forEach((n) => t.objectStore(n).clear());
      t.oncomplete = res; t.onerror = () => rej(t.error);
    })),
  };

  // ---------- sync ----------
  // The engine (sync.js) keeps what the server last said plus every change not yet confirmed, sends and pulls both
  // ways, and only reports "Synced" after the server has confirmed everything.
  const air = window.AirSync.create({ sb, store, getUser: () => st.user });
  const cachedVisits = () => air.view();

  // Phones that still hold unsent values from the old outbox: carry them over so nothing is lost.
  async function migrateLegacy() {
    const old = await outAll();
    for (const it of old) {
      await store.opPut({ opId: "line:" + it.id, type: "line", visitId: null, lineId: it.id, value: it.value ?? null, base: window.AirSync.UNKNOWN, createdAt: new Date().toISOString(), state: "pending", error: null });
      await outDel(it.id);
    }
    const lv = await kvGet("visits");
    if (lv && lv.length && !(await kvGet("server"))) await kvSet("server", { userId: null, pulledAt: null, visits: lv });
    if (lv) await kvSet("visits", []);
  }

  // Every active unit with its client and room, for the History tab (works offline once downloaded).
  async function downloadRegistry() {
    if (!navigator.onLine) return;
    const lists = [
      "id,name,model,serial_number,install_year,client_id,refrigerant,compressor_brand,clients(name,address),sublocations(name),equipment_brands(name),equipment_categories(name),equipment_hp(label)",
      "id,name,model,serial_number,install_year,client_id,clients(name,address),sublocations(name)",
      "id,name,model,serial_number,install_year,client_id,clients(name),sublocations(name)",
    ];
    for (const cols of lists) {
      const reg = await sb.from("equipment").select(cols).eq("active", true).order("name").limit(3000);
      if (!reg.error) { await kvSet("registry", reg.data || []); return; }
    }
  }

  const SYNC_CLS = { synced: "ok", syncing: "wait", waiting: "wait", failed: "bad" };
  function paintSync(s) {
    syncEl.className = "sync " + (SYNC_CLS[s.code] || "wait");
    syncEl.textContent = s.code === "syncing" ? "Syncing…" : s.code === "waiting" && s.pending ? `Waiting to sync · ${s.pending}` : s.label;
    syncEl.title = s.detail || "";
  }
  const showStatus = () => paintSync(air.status());
  let lastCode = null;
  air.onChange((s) => {
    paintSync(s);
    const was = lastCode; lastCode = s.code;
    fdState();
    if (was === "syncing" && s.code !== "syncing") softRender();   // new data arrived: refresh whatever is open
  });
  // Refresh the open screen after a sync, but never while someone is typing or looking at a unit form.
  function softRender() {
    if (!st.user) return;
    if (st.formVisit != null && st.formJob != null) return;
    if (st.tab === "adddel" || st.addEq) return;   // never wipe a form being filled in
    if (document.getElementById("hist-sheet")) return;
    const a = document.activeElement;
    if (a && page.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
      // Typing in the Jobs search or date boxes: update only the results, so new jobs still appear and the box keeps focus.
      if (/^job-(q|from|to)$/.test(a.id)) cachedVisits().then((v) => { lastVisits = v; paintJobs(v); });
      return;
    }
    render();
  }
  let toastT = null;
  function toast(msg) {
    if (/could not|can't|cannot|failed|no longer|over 3 MB|wrong|try again|invalid|refus|not allowed|already/i.test(String(msg))) busyBad = Date.now();
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3200);
  }

  // ---------- helpers ----------
  // A unit is done when the technician taps Mark Done (or, for visits already submitted before that button existed, when every reading was filled in).
  const jobDone = (j) => Boolean(j.completed_at || j._legacyDone);
  const doneCount = (x) => x.jobs.filter(jobDone).length;

  let st = {
    tab: "jobs",
    ad: null,         // Add/Delete tab data
    newJob: null,     // "+ New Service Job" screen
    concern: null,    // "New Concern" screen { data, client, senior, field, date, time }
    vjobs: null,      // "Add Job" screen: jobs added under one visit { visitId, edit: null | "new" | id }
    uedit: null,      // edit a unit added from the phone { visitId, jobId }
    addEq: null,      // "+ Add Equipment" screen: { visitId, mode: "saved" | "new", data }
    auto: true,       // automatic sync on/off
    formVisit: null, formJob: null,   // unit form: visit id + service job id (ids, not list positions, so a background sync cannot shift them)
    equip: null,
    histSection: null, site: 0, unitsScrollTop: 0,
    histView: "equipment", histFrom: "", histTo: "", histOpen: null, histShut: [], histScroll: 0, histFetched: false,   // History tab: kept so Back shows the same list
    user: null,       // { id, email, role, name }
    jobFilter: "today", jobFilterPicked: false, jobQuery: "", jobFrom: "", jobTo: "", jobsScroll: 0, jobScrollReset: false,
    fdDirty: false, fdSaved: false,   // the open unit's findings: typed but not saved / saved this visit to the screen
    jobId: null,      // visit id shown in job detail
    reviewId: null,   // visit id shown in review detail
  };

  // ---------- auth / profile ----------
  async function loadProfile() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    let profile = null;
    if (navigator.onLine) { try { profile = (await sb.from("profiles").select("*").eq("id", session.user.id).single()).data; } catch (e) { /* use the saved copy */ } }
    if (profile && profile.active === false) { try { await signOutHere(); } catch (e) { /* ignore */ } return null; }   // deactivated in Settings → User & Access
    const saved = await kvGet("profile");
    const u = profile ? {
      id: session.user.id, email: session.user.email, role: profile.role || "tech",
      name: profile.full_name || session.user.email.split("@")[0],
    } : (saved && saved.id === session.user.id ? saved : { id: session.user.id, email: session.user.email, role: "tech", name: session.user.email.split("@")[0] });
    if (profile) await kvSet("profile", u);
    return u;
  }

  // ---------- date / status helpers ----------
  const when = (v) => v.scheduled_at || v.visit_date;
  function isToday(dateStr) {
    return Boolean(dateStr) && new Date(dateStr).toDateString() === new Date().toDateString();
  }
  function isUpcoming(dateStr) {
    const eod = new Date(); eod.setHours(23, 59, 59, 999);
    return Boolean(dateStr) && new Date(dateStr) > eod;
  }
  function fmtDate(dateStr) {
    if (!dateStr) return "—";
    return new Date(dateStr).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  const fmtTime = (d) => (d ? new Date(d).toLocaleString("en", { hour: "2-digit", minute: "2-digit" }) : "");
  const LOCKED = window.AirSync.LOCKED;
  const isLocked = (v) => LOCKED.includes(v.state) || v.dispatch_status === "cancelled";
  // One stage per visit, worked out from the same fields the website uses.
  function stageOf(v) {
    if (v.state === "approved") return "approved";
    if (v.state === "invoiced") return "invoiced";
    if (v.state === "review") return "review";
    if (v.state === "cancelled" || v.dispatch_status === "cancelled") return "cancelled";
    if (["draft", "rejected", "open"].includes(v.state) && v.review_notes) return "returned";
    if (v.dispatch_status === "completed") return "completed";
    if (v.dispatch_status === "in_progress" || v.state === "in_progress" || v.started_at) return "wip";
    return "open";
  }
  const STAGES = {
    open: ["s-sched", "Scheduled"], wip: ["s-wip", "In Progress"], review: ["s-review", "For Review"], returned: ["s-ret", "Returned"],
    approved: ["s-done", "Service Report"], invoiced: ["s-done", "Invoice Sent"], completed: ["s-wip", "In Progress"], cancelled: ["s-off", "Cancelled"],
  };
  function statusBadge(v) {
    const [cls, label] = STAGES[stageOf(v)];
    return `<span class="job-badge ${cls}">${label}</span>${v._pending || v._pendingStatus ? `<span class="pend-tag" title="Not sent to the website yet">● not sent</span>` : ""}${v._conflict ? `<span class="pend-tag bad">⚠ check</span>` : ""}`;
  }

  // ---------- unit history ----------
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

  // Every submitted/approved visit that touched this unit (not only ones with readings).
  async function fetchUnitServiceLog(equipmentId) {
    if (!navigator.onLine) return null;
    const ask = (cols) => sb.from("service_jobs").select(cols).eq("equipment_id", equipmentId).order("visit_date", { foreignTable: "service_visits", ascending: false }).limit(100);
    let { data, error } = await ask("id, tech_notes, work_done, service_visits(id, state, dispatch_status, reference, visit_date, technician_name, service_details, work_done)");
    if (error) ({ data, error } = await ask("id, tech_notes, work_done, service_visits(id, state, dispatch_status, reference, visit_date, technician_name)"));
    if (error) ({ data, error } = await ask("id, tech_notes, work_done, service_visits(id, state, reference, visit_date, technician_name)"));
    if (error) throw error;
    return (data || []).filter((j) => ["review", "approved", "invoiced", "closed"].includes(j.service_visits?.state));
  }

  function renderServiceLog(logs) {
    if (logs === null) return `<div class="notice">Service history needs internet connection.</div>`;
    if (!logs.length) return `<div class="svc-log"><div class="svc-hd">Service history</div><div class="notice">No previous service records yet.</div></div>`;
    const rows = logs.map((j) => `<div class="svc-row">
        <div class="svc-date">${esc(fmtDate(j.service_visits?.visit_date))}</div>
        <div class="svc-what">${esc(j.tech_notes || "Serviced (no notes recorded)")}</div>
        <div class="svc-tech">${esc(j.service_visits?.technician_name || "")}</div>
      </div>`).join("");
    return `<div class="svc-log"><div class="svc-hd">${logs.length} ${logs.length === 1 ? "visit" : "visits"} for this unit</div>${rows}</div>`;
  }

  function buildSites(visits) {
    const siteMap = new Map();
    visits.forEach((x) => {
      const vi = x.visit.id;
      const clientName = x.visit.clients?.name || "Unknown";
      if (!siteMap.has(clientName)) siteMap.set(clientName, { name: clientName, location: x.visit.sublocation || "", equips: new Map() });
      const site = siteMap.get(clientName);
      x.jobs.forEach((j) => {
        const eid = j.equipment?.id;
        if (!eid || site.equips.has(eid)) return;
        site.equips.set(eid, { j, vi, ji: j.id });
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
    const SECTION_ORDER = ["Outdoor OFF", "Outdoor ON", "Indoor", "Lines", "Air", "Electrical", "Refrigerant"];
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
    const fmtHistDate = (d) => { const dt = new Date(d); return `${dt.toLocaleString("en", { month: "short" })} ${dt.getDate()} '${String(dt.getFullYear()).slice(2)}`; };
    const fmtDay = (d) => new Date(d).toLocaleString("en", { weekday: "short" });
    const dateHeaders = cols.map((c) => `<th>${esc(fmtHistDate(c.date))}<br><span class="hist-day">${esc(fmtDay(c.date))}</span><br><span class="hist-tech">${esc(c.tech)}</span></th>`).join("");
    const isNumericVal = (v) => /^-?\d+(\.\d+)?$/.test((v || "").trim());
    const isNormalVal = (v, std) => {
      const lv = (v || "").toLowerCase().trim();
      return lv === "normal" || lv === "pass" || lv === "ok" || lv === "good" || (std && lv === std.toLowerCase().trim());
    };
    const rows = fields.map((f) => {
      const cells = cols.map((col) => {
        const r = col.readings.find((x) => x.measurement_fields?.id === f.id);
        if (!r || r.value == null || r.value === "") return `<td class="hist-val">—</td>`;
        const v = r.value;
        if (isNormalVal(v, f.standard) && !r.is_out_of_range) return `<td class="hist-val hist-ok hist-check">✓</td>`;
        if (r.is_out_of_range) return `<td class="hist-val hist-bad"><span class="hist-warn">⚠</span><br><small class="hist-finding">${esc(v)}</small></td>`;
        if (isNumericVal(v)) return `<td class="hist-val hist-ok">${esc(v)}</td>`;
        return `<td class="hist-val hist-ok"><small>${esc(v)}</small></td>`;
      }).join("");
      return `<tr><td class="hist-field"><b>${esc(f.name)}</b>${f.unit ? `<br><small>${esc(f.unit)}</small>` : ""}<br><small class="hist-std">${esc(f.standard) || "—"}</small></td>${cells}</tr>`;
    });
    const tabs = allSections.map((s) => `<button class="sec-tab ${s === section ? "on" : ""}" data-hist-sec="${esc(s)}">${esc(rdSectionName(s))}</button>`).join("");
    return `<div class="sec-tabs">${tabs}</div>
      <div class="hist-wrap"><table class="hist-tbl">
        <thead><tr><th class="hist-field-col">Field &amp; Standard</th>${dateHeaders}</tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table></div>`;
  }

  // ---------- Units area: All Locations → client equipment → unit readings (read-only) ----------
  const normTxt = (t) => String(t || "").toLowerCase();
  // What was entered in Jobs on this phone (including changes not yet synced), so Units shows it straight away.
  let localJobs = [];
  const filledN = (j) => (j.checklist_lines || []).filter((c) => c.value != null && c.value !== "").length + (j.after_lines || []).filter((c) => c.value != null && c.value !== "").length + (j.reading_lines || []).filter((r) => r.value != null && r.value !== "").length;
  function setLocalJobs(visits) {
    localJobs = [];
    (visits || []).forEach((x) => (x.jobs || []).forEach((j) => { const eid = j.equipment?.id; if (eid && filledN(j)) localJobs.push({ id: j.id, equipment_id: eid, visit_date: x.visit.visit_date, service_visits: { visit_date: x.visit.visit_date, technician_name: x.visit.technician_name, reference: x.visit.reference, state: x.visit.state }, checklist_lines: j.checklist_lines || [], after_lines: j.after_lines || [], reading_lines: j.reading_lines || [] }); }));
  }
  const withLocalCounts = (c) => { const out = { ...(c || {}) }; localJobs.forEach((j) => { out[j.equipment_id] = Math.max(out[j.equipment_id] || 0, filledN(j)); }); return out; };
  async function fetchUnitReadCounts(ids) {
    if (!ids.length) return {};
    const key = "readCounts", cache = (await kvGet(key)) || {};
    if (!navigator.onLine) return withLocalCounts(cache);
    const { data, error } = await sb.from("service_jobs").select("equipment_id, visit_date, checklist_lines(value), reading_lines(value)").in("equipment_id", ids).limit(5000);
    if (error) return withLocalCounts(cache);
    const best = {};
    (data || []).forEach((j) => {
      const n = (j.checklist_lines || []).filter((c) => c.value != null && c.value !== "").length + (j.reading_lines || []).filter((r) => r.value != null && r.value !== "").length;
      if (!n) return;
      const cur = best[j.equipment_id];
      if (!cur || String(j.visit_date || "") > cur.d) best[j.equipment_id] = { n, d: String(j.visit_date || "") };
    });
    const out = { ...cache }; ids.forEach((id) => { out[id] = best[id] ? best[id].n : 0; });
    await kvSet(key, out); return withLocalCounts(out);
  }
  // Server jobs for a unit plus this phone's own (newer) copies of the same jobs.
  const mergeLocal = (equipmentId, jobs) => {
    const mine = localJobs.filter((j) => j.equipment_id === equipmentId), ids = new Set(mine.map((j) => j.id));
    return [...(jobs || []).filter((j) => !ids.has(j.id)), ...mine]
      .sort((a, b) => String(b.service_visits?.visit_date || "").localeCompare(String(a.service_visits?.visit_date || ""))).slice(0, 10);
  };
  // Every saved reading for one unit, newest visit first. Cached so it still opens offline.
  async function fetchUnitReadings(equipmentId) {
    const ck = "ur:" + equipmentId;
    if (!navigator.onLine) { const c = (await kvGet(ck)) || null, m = mergeLocal(equipmentId, c); return { rows: m.length ? m : await blankReadingJob([]), offline: true }; }
    const sel = (cl) => sb.from("service_jobs")
      .select("id, service_visits(visit_date, technician_name, reference, state), checklist_lines(" + cl + "), reading_lines(value,is_out_of_range,measurement_fields(name,unit,standard,section,sequence))")
      .eq("equipment_id", equipmentId).order("visit_date", { foreignTable: "service_visits", ascending: false }).limit(40);
    let rr = await sel("key,label,value,standard,phase,section,stage");   // Before / After Service (migration 053), else the old columns
    if (rr.error) rr = await sel("key,label,value,standard,phase,section");
    const error = rr.error;
    const data = (rr.data || []).map((j) => { const all = j.checklist_lines || []; return { ...j, checklist_lines: all.filter((c) => c.stage !== "after"), after_lines: all.filter((c) => c.stage === "after") }; });
    if (error) { const c = (await kvGet(ck)) || null, m = mergeLocal(equipmentId, c); return { rows: m.length ? m : await blankReadingJob([]), error: true }; }
    const jobs = (data || []).filter((j) => (j.checklist_lines || []).some((c) => c.value != null && c.value !== "") || (j.after_lines || []).some((c) => c.value != null && c.value !== "") || (j.reading_lines || []).some((r) => r.value != null && r.value !== ""))
      .sort((a, b) => String(b.service_visits?.visit_date || "").localeCompare(String(a.service_visits?.visit_date || ""))).slice(0, 10);
    await kvSet(ck, jobs);
    const merged = mergeLocal(equipmentId, jobs);
    if (merged.length) return { rows: merged };
    return { rows: await blankReadingJob(data) };
  }
  // A unit with nothing recorded yet still shows the same table, with every inspection item and empty cells.
  async function blankReadingJob(serverJobs) {
    let lines = null;
    const own = (serverJobs || []).find((j) => (j.checklist_lines || []).length);
    if (own) lines = own.checklist_lines;
    if (!lines) lines = (await kvGet("rdTemplate")) || null;
    if (!lines && navigator.onLine) {
      const { data } = await sb.from("service_jobs").select("checklist_lines(key,label,standard,phase,section)").limit(1).order("created_at", { ascending: false });
      const l = data && data[0] && data[0].checklist_lines; if (l && l.length) lines = l;
    }
    if (lines && lines.length) await kvSet("rdTemplate", lines.map((c) => ({ key: c.key, label: c.label, standard: c.standard, phase: c.phase, section: c.section })));
    if (!lines || !lines.length) return null;
    return [{ id: "blank", _blank: true, service_visits: null, checklist_lines: lines.map((c) => ({ ...c, value: null })), reading_lines: [] }];
  }
  // Rows for the table: one per inspection item, grouped by section, with a value per visit. Only items someone actually recorded.
  function buildReadingTable(jobs) {
    const secs = new Map();
    const put = (sec, id, label, unit, std, order, ji, val, bad, after) => {
      if ((val == null || val === "") && !blank) return;
      if (!secs.has(sec)) secs.set(sec, new Map());
      const m = secs.get(sec); if (!m.has(id)) m.set(id, { label, unit, std, order, vals: {}, after: {} });
      const r = m.get(id); (after ? r.after : r.vals)[ji] = { v: val == null ? "" : String(val), bad }; if (!r.std && std) r.std = std;
    };
    const blank = Boolean(jobs[0] && jobs[0]._blank);
    jobs.forEach((j, ji) => {
      (j.checklist_lines || []).filter(rdKeep).forEach((c) => { const sec = rdSection(c), n = keyNo(c); put(sec, "c:" + c.key, c.label || c.key, UNITS[c.key] || "", c.standard, (c.phase ?? 0) * 1000 + n, ji, c.value, false); });
      (j.after_lines || []).filter(rdKeep).forEach((c) => { const sec = rdSection(c), n = keyNo(c); put(sec, "c:" + c.key, c.label || c.key, UNITS[c.key] || "", c.standard, (c.phase ?? 0) * 1000 + n, ji, c.value, false, true); });
      (j.reading_lines || []).forEach((r) => { const f = r.measurement_fields; if (f) put(rdSectionName(f.section), "r:" + f.name, f.name, f.unit || "", f.standard, 100000 + (f.sequence || 0), ji, r.value, r.is_out_of_range); });
    });
    const order = [...secs.keys()].sort((a, b) => { const ia = RD_SECTIONS.indexOf(a), ib = RD_SECTIONS.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    return order.map((name) => ({ name, rows: [...secs.get(name).values()].sort((a, b) => a.order - b.order) }));
  }
  const stdTxt = (t) => { const x = String(t || "").trim(); return !x || x === "—" ? "—" : /^per btu rating$/i.test(x) ? "Per rating" : x; };
  function readingsTableHtml(jobs, secName) {
    const tables = buildReadingTable(jobs);
    if (!tables.length) return `<div class="notice">No readings have been saved for this unit yet.</div>`;
    const sec = tables.find((t) => t.name === secName) || tables[0];
    const chips = tables.map((t) => `<button type="button" class="ur-chip ${t.name === sec.name ? "on" : ""}" data-ursec="${esc(t.name)}">${esc(t.name)}</button>`).join("");
    const head = jobs.map((j) => { if (j._blank) return `<th colspan="2">No data yet<small>Blank until a visit is filled</small></th>`; const d = j.service_visits?.visit_date ? new Date(j.service_visits.visit_date) : null;
      return `<th colspan="2">${d ? esc(d.toLocaleString("en", { month: "short", day: "numeric" }) + " '" + String(d.getFullYear()).slice(2)) : "—"}<small>${d ? esc(d.toLocaleString("en", { weekday: "short" }) + " " + d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })) : ""}</small><small>${esc(j.service_visits?.technician_name || "")}</small></th>`; }).join("");
    const head2 = jobs.map(() => `<th class="ur-h2">Before</th><th class="ur-h2">After</th>`).join("");
    const cellOf = (x) => { if (!x || x.v === "") return `<td class="ur-v none">—</td>`;
      const good = /^(normal|no leak|clean)$/i.test(x.v.split(" — ")[0]);
      return `<td class="ur-v ${x.bad ? "bad" : good ? "ok" : /^(needs|leak)/i.test(x.v) ? "warn" : ""}">${good && x.v.indexOf(" — ") < 0 ? "✓" : esc(x.v)}</td>`; };
    const body = sec.rows.map((r) => `<tr><th scope="row" class="ur-item"><b>${esc(r.label)}</b>${r.unit ? ` <span>(${esc(r.unit)})</span>` : ""}</th>${jobs.map((_, i) => cellOf(r.vals[i]) + cellOf(r.after && r.after[i])).join("")}</tr>`).join("");
    return `<div class="ur-chips" role="tablist" aria-label="Reading categories">${chips}</div>
      <div class="ur-wrap"><table class="ur-tbl"><thead><tr><th class="ur-item" rowspan="2">Inspection Item (Unit)</th>${head}</tr><tr>${head2}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  async function unitsRegistry(visits) {
    let reg = (await kvGet("registry")) || [];
    if (!reg.length && navigator.onLine) { try { await downloadRegistry(); reg = (await kvGet("registry")) || []; } catch (e) { /* use what is on the phone */ } }
    return historyUnits(visits, reg).map((u) => ({ ...u.eq, _sub: u.sub, _client: u.client, _cid: u.eq.client_id || u.client, _addr: u.eq.clients?.address || "" }));
  }
  function clientList(units) {
    const m = new Map();
    units.forEach((u) => { if (!m.has(u._cid)) m.set(u._cid, { id: u._cid, name: u._client, addr: u._addr, units: [] }); const c = m.get(u._cid); if (!c.addr && u._addr) c.addr = u._addr; c.units.push(u); });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  const unitMatches = (u, q) => !q || normTxt([u.name, u.model, u.serial_number, u._sub].join(" ")).includes(q);
  function locationsHtml(clients, q) {
    const words = normTxt(q).split(/\s+/).filter(Boolean);
    const hit = (c) => !words.length || words.every((w) => normTxt(c.name + " " + c.addr).includes(w) || c.units.some((u) => unitMatches(u, w)));
    const list = clients.filter(hit);
    if (!list.length) return `<div class="notice">Nothing matches "${esc(q)}".</div>`;
    return list.map((c) => {
      const um = words.length ? c.units.filter((u) => words.every((w) => unitMatches(u, w)) && !words.every((w) => normTxt(c.name + " " + c.addr).includes(w))) : [];
      return `<button class="loc-card" data-uc="${esc(c.id)}"><span class="loc-ic" aria-hidden="true">🏢</span><span class="loc-tx"><b>${esc(c.name)}</b>
        ${c.addr ? `<small>📍 ${esc(c.addr)}</small>` : ""}<small>❄ ${c.units.length} equipment unit${c.units.length === 1 ? "" : "s"}</small>
        ${um.length ? `<small class="loc-hit">Matches: ${esc(um.slice(0, 3).map((u) => u.name).join(", "))}${um.length > 3 ? "…" : ""}</small>` : ""}</span><span class="unit-chev">›</span></button>`; }).join("");
  }
  function clientUnitsHtml(c, q, subSel, counts) {
    const words = normTxt(q).split(/\s+/).filter(Boolean);
    const units = c.units.filter((u) => words.every((w) => unitMatches(u, w)));
    const subs = [...new Set(c.units.map((u) => u._sub))].sort((a, b) => a.localeCompare(b));
    const shown = units.filter((u) => !subSel || u._sub === subSel);
    const chips = subs.length > 1 ? `<div class="ur-chips"><button type="button" class="ur-chip ${!subSel ? "on" : ""}" data-usub="">All</button>${subs.map((x) => `<button type="button" class="ur-chip ${subSel === x ? "on" : ""}" data-usub="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : "";
    const by = new Map(); shown.forEach((u) => { if (!by.has(u._sub)) by.set(u._sub, []); by.get(u._sub).push(u); });
    const rows = [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([sub, list]) => `<div class="unit-sub-hd">${esc(sub.toUpperCase())} (${list.length})</div>` + list.sort((a, b) => String(a.name).localeCompare(String(b.name))).map((u) => {
      const n = counts ? counts[u.id] : undefined;
      return `<button class="unit-row" data-ueq="${esc(u.id)}"><div><div class="unit-row-name">${esc(u.name)}</div><div class="unit-row-meta">${esc([u.model, u.serial_number ? "SN " + u.serial_number : ""].filter(Boolean).join(" • ") || "—")}</div><div class="unit-row-meta">${esc(u._sub)}</div></div>
        <span class="ur-badge ${n > 0 ? "has" : ""}">${n == null ? "…" : n > 0 ? n + (n === 1 ? " reading" : " readings") : "No readings yet"}</span><span class="unit-chev">›</span></button>`; }).join("")).join("");
    return { chips, rows: rows || `<div class="notice">No units match.</div>` };
  }
  function unitDetailsHtml(u) {
    const f = (k, v) => v ? `<div class="ud-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>` : "";
    return `<div class="card ud-card">${f("Client", u._client)}${f("Address", u._addr)}${f("Location", u._sub)}${f("Brand", u.equipment_brands?.name)}${f("Type", u.equipment_categories?.name)}${f("Model", u.model)}${f("Serial number", u.serial_number)}${f("Capacity", u.equipment_hp?.label)}${f("Refrigerant", u.refrigerant)}${f("Compressor", u.compressor_brand)}${f("Installed", u.install_year)}</div><div id="svc-log"><div class="notice">Loading service history…</div></div>`;
  }

  async function renderUnitsArea(visits) {
    setLocalJobs(visits);
    const units = await unitsRegistry(visits);
    if (!units.length) { page.innerHTML = pageHd("Units") + `<div class="notice">No units on this phone yet. Connect to the internet and tap <b>Download</b> under More.</div>`; return; }
    const clients = clientList(units);
    const client = st.uc != null ? clients.find((c) => String(c.id) === String(st.uc)) : null;
    const unit = client && st.ueq ? client.units.find((u) => u.id === st.ueq) : null;
    page.scrollTop = 0;

    if (unit) {                                                   // screen 3: one unit, view-only
      const sum = [unit.equipment_brands?.name, unit.model, unit.serial_number ? "SN " + unit.serial_number : "", unit._sub].filter(Boolean).join(" • ");
      page.innerHTML = `<button class="back" data-uback>← ${esc(client.name)}</button>
        <div class="jd-hd ur-hd"><div class="jd-client">${esc(unit.name)}</div><div class="jd-ref">${esc(sum)}</div></div>
        <div class="ur-tabs" role="tablist"><button class="ur-tab ${st.etab !== "details" ? "on" : ""}" data-etab="readings">Readings</button><button class="ur-tab ${st.etab === "details" ? "on" : ""}" data-etab="details">Unit Details</button></div>
        <div id="ur-body">${skeletonHTML}</div>`;
      page.querySelector("[data-uback]").onclick = () => { st.ueq = null; st.etab = null; st.rsec = null; render(); };
      page.querySelectorAll("[data-etab]").forEach((b) => b.onclick = () => { st.etab = b.dataset.etab; renderUnitsArea(visits); });
      const body = document.getElementById("ur-body");
      if (st.etab === "details") {
        body.innerHTML = unitDetailsHtml(unit);
        fetchUnitServiceLog(unit.id).then((logs) => { const el = document.getElementById("svc-log"); if (el) el.innerHTML = renderServiceLog(logs); }).catch(() => { const el = document.getElementById("svc-log"); if (el) el.innerHTML = `<div class="notice">Could not load service history.</div>`; });
        return;
      }
      const draw = (res) => {
        const el = document.getElementById("ur-body"); if (!el || st.etab === "details") return;
        if (!res.rows) { el.innerHTML = `<div class="notice">${res.offline ? "Readings need an internet connection the first time you open a unit." : "Could not load readings."}</div>`; return; }
        el.innerHTML = (res.offline ? `<div class="notice">Offline — showing the last readings saved on this phone.</div>` : "") + readingsTableHtml(res.rows, st.rsec);
        el.querySelectorAll("[data-ursec]").forEach((b) => b.onclick = (ev) => { st.rsec = b.dataset.ursec; draw(res); const on = document.querySelector(".ur-chip.on"); if (on) on.scrollIntoView({ inline: "center", block: "nearest" }); });
        const on = el.querySelector(".ur-chip.on"); if (on) on.scrollIntoView({ inline: "center", block: "nearest" });
      };
      fetchUnitReadings(unit.id).then(draw).catch(() => draw({ rows: null, error: true }));
      return;
    }

    if (client) {                                                  // screen 2: the client's equipment
      page.innerHTML = `<button class="back" data-ubackl>← All Locations</button>
        <div class="jd-hd"><div class="jd-client">${esc(client.name)}</div><div class="jd-ref">${client.addr ? "📍 " + esc(client.addr) + " · " : ""}${client.units.length} unit${client.units.length === 1 ? "" : "s"}</div></div>
        <div class="u-stick"><input class="u-search" id="u-search" type="search" placeholder="Search units (name, model, serial)…" value="${esc(st.usearch2 || "")}" aria-label="Search units"></div>
        <div id="u-chips"></div><div id="u-rows" class="unit-list"></div>`;
      page.querySelector("[data-ubackl]").onclick = () => { st.uc = null; st.usub = null; st.usearch2 = ""; render(); };
      const counts = withLocalCounts(await kvGet("readCounts"));
      const paint = (cn) => {
        const r = clientUnitsHtml(client, st.usearch2, st.usub, cn);
        document.getElementById("u-chips").innerHTML = r.chips; document.getElementById("u-rows").innerHTML = r.rows;
        page.querySelectorAll("[data-usub]").forEach((b) => b.onclick = () => { st.usub = b.dataset.usub || null; paint(cn); });
        page.querySelectorAll("[data-ueq]").forEach((b) => b.onclick = () => { st.ueq = b.dataset.ueq; st.etab = null; st.rsec = null; render(); });
      };
      let cur = counts; paint(cur);
      document.getElementById("u-search").oninput = (e) => { st.usearch2 = e.target.value; paint(cur); };
      fetchUnitReadCounts(client.units.map((u) => u.id)).then((c) => { if (st.uc == null || st.ueq) return; cur = c; paint(cur); });
      return;
    }

    page.innerHTML = pageHd("Units", "Clients, locations, and their equipment units") + `
      <div class="u-stick"><input class="u-search" id="u-search" type="search" placeholder="Search client, location, or unit…" value="${esc(st.usearch || "")}" aria-label="Search locations"></div>
      <div id="u-list"></div>`;
    const paint = () => { document.getElementById("u-list").innerHTML = locationsHtml(clients, st.usearch); page.querySelectorAll("[data-uc]").forEach((b) => b.onclick = () => { st.uc = b.dataset.uc; st.usub = null; st.usearch2 = ""; render(); }); };
    paint(); document.getElementById("u-search").oninput = (e) => { st.usearch = e.target.value; paint(); };
  }

  // ---------- screens ----------
  // Jobs = visits assigned to me. Reports waiting for review that belong to other technicians live in the Review tab.
  const isMine = (v) => st.user?.role === "manager" || [v.technician_id, v.senior_technician_id, v.assigned_to].includes(st.user?.id);
  const JI = (p) => `<svg class="ji" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const JIC = {
    search: JI('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    cal: JI('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>'),
    pin: JI('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>'),
    x: JI('<path d="M6 6l12 12M18 6 6 18"/>'),
    check: JI('<path d="m5 12 5 5 9-10"/>'),
    person: JI('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    ret: JI('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  };
  const ymd = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
  const fromYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const shortDay = (d) => d.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  function dayLabel(w) {
    const d = new Date(w), t = new Date(), tm = new Date(); tm.setDate(t.getDate() + 1);
    return ymd(d) === ymd(t) ? "Today" : ymd(d) === ymd(tm) ? "Tomorrow" : shortDay(d);
  }
  const timeLabel = (v) => (v.scheduled_at ? new Date(v.scheduled_at).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }) : "");
  // Everything a technician might type: client, job number, location, address, the customer's issue, the units.
  function jobText(x) {
    const v = x.visit, bits = [v.clients?.name, v.reference, v.sublocation, v.clients?.address, v.customer_concern, v.request_details, v.service_details, v.diagnosis];
    x.jobs.forEach((j) => bits.push(j.equipment?.name, j.equipment?.model, j.equipment?.sublocations?.name));
    return bits.filter((b) => typeof b === "string").join(" ").toLowerCase();
  }
  const matchesQuery = (x, q) => { const t = q.toLowerCase().split(/\s+/).filter(Boolean); if (!t.length) return true; const hay = jobText(x); return t.every((w) => hay.includes(w)); };
  function matchesDate(x, mode) {
    const w = when(x.visit);
    if (mode === "all") return true;
    if (!w) return false;
    if (mode === "today") return isToday(w);
    if (mode === "upcoming") return isUpcoming(w);
    const k = ymd(w);
    return (!st.jobFrom || k >= st.jobFrom) && (!st.jobTo || k <= st.jobTo);
  }
  // Every tab starts with the same page header: big title, small grey line under it.
  const pageHd = (title, sub) => `<div class="pg-hd"><div class="title">${esc(title)}</div>${sub ? `<div class="pg-sub">${esc(sub)}</div>` : ""}</div>`;
  // One job card for the Jobs list and the Review list, so they always look the same.
  const jobCard = (x) => jobCardHtml(x, false);
  function jobCardHtml(x, review) {
    const v = x.visit, done = doneCount(x), total = x.jobs.length, pct = total ? Math.round(done / total * 100) : 0;
    const stage = stageOf(v), w = when(v), tm = timeLabel(v), isDay = w && dayLabel(w) === "Today";
    const notes = v.review_notes || "";
    return `<button class="job-card" data-st="${stage}" ${review ? "data-review" : "data-job"}="${esc(v.id)}">
      <div class="jc-top"><div class="jc-client">${esc(v.clients?.name || "—")}</div><span class="jc-badge">${statusBadge(v)}</span></div>
      <div class="jc-ref">${esc(v.reference)}</div>
      <div class="jc-row">${JIC.pin}<span>${esc(v.sublocation || v.clients?.address || "—")}</span></div>
      ${review ? `<div class="jc-row">${JIC.person}<span>${esc(v.technician_name || "—")}</span></div>` : ""}
      <div class="jc-meta">
        <span class="jc-when${isDay ? " today" : ""}">${JIC.cal}<span>${w ? `<b>${esc(dayLabel(w))}</b>${tm ? ` · ${esc(tm)}` : ""}` : "Not scheduled"}</span></span>
        <span class="jc-units${total && done === total ? " all" : ""}">${total && done === total ? JIC.check : ""}${done} of ${total} units</span>
      </div>
      <div class="jc-bar${total && done === total ? " all" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      ${stage === "returned" ? `<div class="job-card-returned">${JIC.ret}<span>Returned: ${esc(notes.slice(0, 70))}${notes.length > 70 ? "…" : ""}</span></div>` : ""}
    </button>`;
  }
  // The results area (count line + cards). Redrawn on its own while typing so the search box keeps focus.
  function jobResults(visits) {
    const mine = visits.filter((x) => isMine(x.visit));
    const base = mine.filter((x) => matchesQuery(x, st.jobQuery));
    const list = base.filter((x) => matchesDate(x, st.jobFilter)).sort((a, b) => new Date(when(a.visit) || 0) - new Date(when(b.visit) || 0));
    const label = st.jobFilter === "today" ? "today" : st.jobFilter === "upcoming" ? "upcoming" : st.jobFilter === "custom"
      ? (st.jobFrom || st.jobTo ? `${st.jobFrom ? shortDay(fromYmd(st.jobFrom)) : "…"} – ${st.jobTo ? shortDay(fromYmd(st.jobTo)) : "…"}` : "any date") : "all dates";
    const head = `<div class="jobs-count"><b>${list.length}</b> ${list.length === 1 ? "job" : "jobs"} · ${esc(label)}${st.jobQuery.trim() ? ` · “${esc(st.jobQuery.trim())}”` : ""}</div>`;
    if (!list.length) {
      const why = st.jobQuery.trim() ? `Nothing matches “${esc(st.jobQuery.trim())}” for this date filter.` : st.jobFilter === "today" ? "No jobs are scheduled for today." : st.jobFilter === "upcoming" ? "You have no upcoming jobs." : st.jobFilter === "custom" ? "No jobs fall inside this date range." : "No jobs to show.";
      return head + `<div class="jempty">${JIC.cal}<b>No jobs found</b><p>${why}</p>${st.jobQuery.trim() || st.jobFilter !== "all" ? `<button type="button" class="jempty-btn" data-jclear>Show all jobs</button>` : ""}</div>`;
    }
    return head + `<div class="job-list">${list.map(jobCard).join("")}</div>`;
  }
  function jobChipCounts(visits) {
    const base = visits.filter((x) => isMine(x.visit) && matchesQuery(x, st.jobQuery));
    const c = {};
    ["today", "upcoming", "all", "custom"].forEach((m) => { c[m] = base.filter((x) => matchesDate(x, m)).length; });
    return c;
  }
  function jobsView(all) {
    const visits = all.filter((x) => isMine(x.visit));
    if (!visits.length) {
      const s = air.status();
      return pageHd("Jobs", "Visits assigned to you") + `<div class="notice">${s.code === "syncing" ? "Loading your visits…" : "No visits assigned to you yet. Open <b>More</b> and tap <b>Sync now</b> to check for new ones."}</div>`;
    }
    // Until the technician picks a filter themselves, open on the first one that has jobs, so a newly assigned
    // job for another day is not hidden behind an empty "Today".
    if (!st.jobFilterPicked) {
      const t = visits.some((x) => isToday(when(x.visit))), u = visits.some((x) => isUpcoming(when(x.visit)));
      st.jobFilter = t ? "today" : u ? "upcoming" : "all";
    }
    const c = jobChipCounts(all);
    const chip = (m, label, icon) => `<button type="button" class="jf-btn${st.jobFilter === m ? " on" : ""}" data-filter="${m}" aria-pressed="${st.jobFilter === m}">${icon || ""}${label}${m !== "custom" ? `<span class="jf-n">${c[m]}</span>` : ""}</button>`;
    const range = st.jobFilter === "custom" ? `<div class="jrange">
        <label>From<input type="date" id="job-from" value="${esc(st.jobFrom)}" max="${esc(st.jobTo)}"></label>
        <label>To<input type="date" id="job-to" value="${esc(st.jobTo)}" min="${esc(st.jobFrom)}"></label>
      </div>` : "";
    const hr = new Date().getHours(), greet = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    const first = String(st.user?.name || "").split(" ")[0];
    const hero = `<div class="c-hero"><div class="c-hero-date">${esc(new Date().toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" }))}</div>
      <div class="c-hero-hi">${greet}${first ? ", " + esc(first) : ""}</div></div>`;
    return hero + `<div class="jobs-top${st.jobFilter === "custom" ? " tall" : ""}">
      <div class="jsearch">${JIC.search}<input id="job-q" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Client, job no., location, issue" aria-label="Search jobs by client, job number, location or issue" value="${esc(st.jobQuery)}"><button type="button" class="jclear" id="job-qx" aria-label="Clear search"${st.jobQuery ? "" : " hidden"}>${JIC.x}</button></div>
      <div class="job-filters" role="group" aria-label="Date filter">${chip("all", "All")}${chip("today", "Today")}${chip("upcoming", "Upcoming")}${chip("custom", "Custom", JIC.cal)}</div>
      ${range}
    </div><div id="job-results">${jobResults(all)}</div>`;
  }

  const lines = (v) => (Array.isArray(v) ? v : v ? [String(v)] : []).filter(Boolean);
  const unitPhotos = (x, j) => (x.photos || []).filter((p) => p.job_id === j.id);
  const hasFindings = (x, j) => Boolean(j.diagnosis || lines(j.work_performed).length || lines(j.recommendations).length || unitPhotos(x, j).length);
const isPdfData = (u) => /^data:application\/pdf/i.test(String(u || ""));
  const unitPics = (x, j) => unitPhotos(x, j).filter((p) => !isPdfData(p.image));
  // Before / After Service: each stage keeps its own PDF reports. With no stage asked for, all of the unit's PDFs are returned.
  const unitPdfs = (x, j, stage) => unitPhotos(x, j).filter((p) => isPdfData(p.image) && (!stage || (p.stage === "after" ? "after" : "before") === stage));
  const pdfStageOf = (j) => ((j.after_lines || []).length && st.rdStage === "after" ? "after" : "before");
  // A PDF is stored with its file name inside the data address (data:application/pdf;name=...;base64,...), so the name survives without a new column.
  const pdfFileName = (u) => { const m = /^data:application\/pdf;name=([^;,]+)/i.exec(String(u || "")); try { return m ? decodeURIComponent(m[1]) : "PDF report"; } catch (e) { return "PDF report"; } };
  const namedPdfUrl = (url, name) => "data:application/pdf;name=" + encodeURIComponent(String(name || "report.pdf").replace(/[^\w.\- ()]/g, "_")) + ";base64," + String(url).slice(String(url).indexOf(",") + 1);
  const pdfPayload = (u) => String(u || "").slice(String(u || "").indexOf(",") + 1);
  const pdfKB = (u) => Math.max(1, Math.round(pdfPayload(u).length * 0.75 / 1024));
  const pdfBlob = (u) => { const b = atob(pdfPayload(u)), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type: "application/pdf" }); };
  function photoGrid(x, j) {
    const locked = isLocked(x.visit), photos = unitPics(x, j);
    const thumbs = photos.map((p) => `<div class="ph"><img src="${esc(p.image)}" alt="Photo of ${esc(j.equipment?.name || "this unit")}">${p._pending ? `<span class="ph-tag">not sent</span>` : ""}</div>`).join("");
    const add = !locked && photos.length < 12 ? `<button type="button" class="ph-add" data-add-photo="cam">📷<span>Take photo</span></button><button type="button" class="ph-add" data-add-photo="lib">🖼<span>Photo library</span></button><input type="file" id="ph-cam" accept="image/*" capture="environment" hidden><input type="file" id="ph-lib" accept="image/*" hidden>` : "";
    return thumbs + add;
  }
  // PDF Measurement Reports: kept apart from the photos. Each row is one attached file; the panel under it says what was read from it.
  function pdfRows(x, j, locked) {
    const pdfs = unitPdfs(x, j, (j.after_lines || []).length ? pdfStageOf(j) : undefined);
    return pdfs.length ? pdfs.map((p) => `<div class="pdf-row" data-pdf-id="${esc(p.id)}"><span class="pdf-ic" aria-hidden="true">PDF</span><span class="pdf-meta"><b>${esc(pdfFileName(p.image))}</b><small>${p._pending ? "Waiting to send" : "Sent"} · ${pdfKB(p.image)} KB</small></span><span class="pdf-acts"><button type="button" class="pdf-b" data-pdf-view>View</button>${locked ? "" : `<button type="button" class="pdf-b" data-pdf-read>Read</button>`}</span></div>`).join("") : `<div class="pdf-empty">No report attached yet</div>`;
  }
  function pdfBox(x, j, locked) {
    return `<div class="pdf-box"><div class="pdf-list" data-pdf-list>${pdfRows(x, j, locked)}</div>${locked ? "" : `<button type="button" class="pdf-attach" data-add-photo="pdf"><b>Attach PDF report</b><small>Job Link or MeasureQuick. The readings are filled in for you.</small></button>`}<div class="pdf-res-slot"></div></div>`;
  }
  // Findings & work for ONE AC unit. Everything here is saved under that unit, never under the whole visit.
  function unitFindingsCard(x, j) {
    const locked = isLocked(x.visit), photos = unitPics(x, j);
    const work = lines(j.work_performed), recs = lines(j.recommendations), ro = locked ? "readonly" : "";
    const body = locked && !j.diagnosis && !work.length && !recs.length ? `<div class="sub" style="padding:0 16px 14px;color:#6b7587">No findings were recorded for this unit.</div>` : `
      <div class="fd-f"><label for="fd-diag">Diagnosis / findings</label><textarea id="fd-diag" data-fd="diagnosis" rows="3" ${ro} placeholder="What did you find on this unit?">${esc(j.diagnosis || "")}</textarea></div>
      <div class="fd-f"><label for="fd-work">Work performed <small>one item per line</small></label><textarea id="fd-work" data-fd="work_performed" rows="4" ${ro} placeholder="e.g. Cleaned indoor filter">${esc(work.join("\n"))}</textarea></div>
      <div class="fd-f"><label for="fd-recs">Recommendations <small>one item per line</small></label><textarea id="fd-recs" data-fd="recommendations" rows="3" ${ro} placeholder="e.g. Replace capacitor at next visit">${esc(recs.join("\n"))}</textarea></div>`;
    return `<div class="fd-panel" id="fd-panel" role="dialog" aria-modal="true" aria-label="Findings and work" hidden>
      <div class="fd-sheet"><div class="fd-sheet-hd"><b>Findings &amp; work · ${esc(j.equipment?.name || "this unit")}</b><button type="button" class="fd-close" id="fd-close" aria-label="Close">✕</button></div>
      <div class="card fd-card" id="fd-card">${body}
      <div class="fd-f"><label>Photos of this Unit <small>${photos.length} of 12 · saved as soon as you add them</small></label><div class="ph-grid" id="ph-grid">${photoGrid(x, j)}</div></div>
      <div class="fd-f"><label>PDF Measurement Reports</label>${pdfBox(x, j, locked)}${locked ? "" : `<input type="file" id="ph-pdf" accept="application/pdf" hidden>`}</div>
      ${locked ? "" : `<div class="fd-save"><button type="button" class="btn teal" id="fd-save">Save findings &amp; work</button><div class="fd-state" id="fd-state" role="status" aria-live="polite"></div></div>`}</div></div></div>`;
  }
  // Read-only version, used when a reviewer looks at a submitted report.
  function unitFindingsReadonly(x, j) {
    const work = lines(j.work_performed), recs = lines(j.recommendations), photos = unitPics(x, j), pdfs = unitPdfs(x, j);
    if (!j.diagnosis && !work.length && !recs.length && !photos.length && !pdfs.length) return `<div class="rv-unit-find muted">No findings recorded for this unit.</div>`;
    return `<div class="rv-unit-find">
      ${j.diagnosis ? `<b>Findings</b><br>${esc(j.diagnosis)}<br>` : ""}
      ${work.length ? `<b>Work performed</b><br>${work.map((t) => "• " + esc(t)).join("<br>")}<br>` : ""}
      ${recs.length ? `<b>Recommendations</b><br>${recs.map((t) => "• " + esc(t)).join("<br>")}` : ""}
      ${photos.length ? `<div class="ph-grid">${photos.map((p) => `<div class="ph"><img src="${esc(p.image)}" alt="Unit photo"></div>`).join("")}</div>` : ""}
      ${pdfs.length ? `<div class="pdf-box"><b>PDF Measurement Reports</b><div class="pdf-list">${pdfRows(x, j, true)}</div></div>` : ""}</div>`;
  }
  // Notes written before findings were kept per unit (whole-visit). Shown read-only so nothing is lost.
  function visitNotesLegacy(x) {
    const v = x.visit, work = lines(v.work_performed), recs = lines(v.recommendations), legacyPhotos = (x.photos || []).filter((p) => !p.job_id);
    if (!(v.diagnosis || work.length || recs.length || legacyPhotos.length) || x.jobs.length < 2) return "";
    return `<div class="jd-concern"><b>Earlier notes for the whole visit</b><br>${v.diagnosis ? esc(v.diagnosis) + "<br>" : ""}${work.map((t) => "• " + esc(t)).join("<br>")}${work.length && recs.length ? "<br>" : ""}${recs.map((t) => "• " + esc(t)).join("<br>")}${legacyPhotos.length ? `<br><small>${legacyPhotos.length} photo${legacyPhotos.length > 1 ? "s" : ""} saved on the website</small>` : ""}</div>`;
  }

  // Chat-app style job page: centred header, then the units as a list (To do, Done) and Close job at the end.
  const JC = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const JC_IC = {
    back: JC('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
    more: JC('<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>'),
    site: JC('<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3"/>'),
    unit: JC('<rect x="3" y="6" width="18" height="9" rx="2"/><path d="M7 11h10M8 19v-1M12 20v-2M16 19v-1"/>'),
    check: JC('<path d="M5 12l5 5 9-10"/>'),
  };
  // Three-dot menu on Job Details: only "Delete Job" for now. Confirmation first; the database refuses jobs with readings, a report or an invoice.
  const TRASH = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6"/></svg>';
  function jobProtectedReason(x) {
    const v = x.visit;
    if (v.state && v.state !== "draft") return "This job has a service report, so it cannot be deleted.";
    if (x.jobs.some((j) => [...(j.checklist_lines || []), ...(j.after_lines || [])].some((c) => c.value != null && String(c.value).trim() !== "") || (j.reading_lines || []).some((r) => r.value != null))) return "This job already has readings, so it cannot be deleted.";
    return "";
  }
  function openJobMenu(btn) {
    document.querySelectorAll(".jm-back").forEach((e) => e.remove());
    const back = document.createElement("div"); back.className = "jm-back";
    back.innerHTML = `<div class="jm-pop" role="menu"><button type="button" role="menuitem" class="jm-item danger" data-jm-del>${TRASH}<span>Delete Job</span></button></div>`;
    document.body.appendChild(back);
    const r = btn.getBoundingClientRect(), pop = back.querySelector(".jm-pop");   // sits under the three dots, also when the phone is shown inside a wider window
    pop.style.top = Math.round(r.bottom + 4) + "px"; pop.style.right = "auto";
    pop.style.left = Math.round(Math.max(8, Math.min(r.right - pop.offsetWidth, window.innerWidth - pop.offsetWidth - 8))) + "px";
    const close = () => { back.classList.add("out"); setTimeout(() => back.remove(), 130); };
    back.onclick = (e) => { if (e.target === back) close(); };
    back.querySelector("[data-jm-del]").onclick = () => { close(); confirmDeleteJob(); };
  }
  function confirmDeleteJob() {
    const x = (lastVisits || []).find((q) => q.visit.id === st.jobId); if (!x) return;
    const why = jobProtectedReason(x), v = x.visit;
    const back = document.createElement("div"); back.className = "mi-back";
    back.innerHTML = `<div class="mi-sheet" role="alertdialog" aria-modal="true"><div class="mi-k">${why ? "Cannot delete" : "Delete job"}</div><div class="mi-t">${esc(v.clients?.name || "Job")} · ${esc(v.reference || "")}</div>
      <p class="jm-txt">${why ? esc(why) : "Delete this job and its units? This cannot be undone. It is removed from the website too."}</p>
      <div class="mi-btns">${why ? "" : `<button type="button" class="jm-confirm" data-jm-yes>${TRASH}<span>Delete Job</span></button>`}</div><button type="button" class="mi-cancel">${why ? "OK" : "Cancel"}</button></div>`;
    document.body.appendChild(back);
    const close = () => { back.style.opacity = "0"; setTimeout(() => back.remove(), 150); };
    back.onclick = (e) => { if (e.target === back) close(); };
    back.querySelector(".mi-cancel").onclick = close;
    const yes = back.querySelector("[data-jm-yes]"); if (!yes) return;
    yes.onclick = async () => {
      if (yes.dataset.busy) return;
      const done = busy(yes, "Deleting…"); const t0 = Date.now();
      try {
        await air.deleteJob(v.id);
        await new Promise((r) => setTimeout(r, Math.max(0, 900 - (Date.now() - t0))));
        close(); st.jobId = null; st.formVisit = null; st.formJob = null; st.tab = "jobs";
        toast("Job deleted."); render();
      } catch (e) { done(); close(); toast(e.message || "Could not delete the job. Try again."); }
    };
  }
  function jobDetailView(x) {
    const v = x.visit, vid = v.id;
    const done = doneCount(x), total = x.jobs.length;
    const stage = stageOf(v), locked = isLocked(v);
    const row = (j) => {
      const eq = j.equipment, isDone = jobDone(j), pend = (j.checklist_lines || []).some((c) => c._pending);
      const doneAt = j.completed_at ? new Date(j.completed_at).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
      const notSent = pend || j._pending || (isDone && j._donePending) ? ` <span class="pend-tag">● not sent</span>` : "";
      const conflict = isDone && j._doneConflict ? ` <span class="pend-tag bad">⚠ check</span>` : "";
      const meta = isDone ? [j.completed_by_name || "Technician", doneAt] : [eq?.model, "···" + String(eq?.serial_number || "").slice(-4)];
      // A submitted visit can still have units marked done by a reviewer (manager / senior technician).
      const mark = !isDone && !j._unitPending && (!locked || (stage === "review" && canManageEquip())) ? `<button type="button" class="jchat-pill" data-markdone="${esc(vid)}:${esc(j.id)}" aria-label="Mark ${esc(eq?.name || "unit")} done">Mark done</button>` : "";
      const reopen = isDone && !locked ? `<button type="button" class="jchat-pill quiet" data-reopen="${esc(vid)}:${esc(j.id)}">Reopen</button>` : "";
      const edit = j.added_at && !locked ? `<button type="button" class="jchat-pill quiet" data-uedit="${esc(vid)}:${esc(j.id)}">Edit</button>` : "";
      return `<div class="jchat-row${isDone ? " done" : ""}"><button type="button" class="jchat-main" data-vunit="${esc(vid)}:${esc(j.id)}" data-equip-id="${esc(eq?.id || "")}" data-equip-name="${esc(eq?.name || "")}" data-equip-serial="${esc(eq?.serial_number || "")}" data-equip-sub="${esc(eq?.sublocations?.name || "")}">
          <span class="jchat-av">${JC_IC.unit}</span><span class="jchat-tx"><b>${esc(eq?.name)}</b><small>${esc(meta.filter(Boolean).join(" · "))}${notSent}${conflict}</small>${j.added_at ? `<small>${esc(whoWhen("Added by", j.added_by_name, j.added_at))}${j.updated_by_name && j.updated_by_name !== j.added_by_name ? " · " + esc("Edited by " + j.updated_by_name) : ""}</small>` : ""}</span></button>${edit}${mark}${reopen}</div>`;
    };
    // Units still to do are grouped by exact location, so the tech sees Lobby, Gym, etc. separately.
    const groups = new Map();
    x.jobs.filter((j) => !jobDone(j)).forEach((j) => {
      const loc = j.equipment?.sublocations?.name || "Unassigned";
      if (!groups.has(loc)) groups.set(loc, []);
      groups.get(loc).push(j);
    });
    const todo = [...groups].map(([loc, list]) => `<div class="jchat-sec">To do · ${esc(loc)}</div>${list.map(row).join("")}`).join("");
    const doneList = x.jobs.filter((j) => jobDone(j));
    const doneRows = doneList.length ? `<div class="jchat-sec">Done</div>${doneList.map(row).join("")}` : "";
    const canSubmit = !locked && done === total && total > 0;
    const c = v.clients || {};
    const end = v.scheduled_end_at ? ` – ${esc(fmtTime(v.scheduled_end_at))}` : "";
    const tel = c.phone ? `<a href="tel:${esc(String(c.phone).replace(/[^+\d]/g, ""))}">${esc(c.phone)}</a>` : "";
    const where = [c.address ? esc(c.address) : "", c.contact_person ? esc(c.contact_person) : "", tel].filter(Boolean).join(" · ");
    const finish = locked ? "" : `<div class="jchat-sec">Finish</div>${canSubmit
      ? `<button type="button" class="jchat-finish" data-submitjob="${esc(vid)}">${JC_IC.check}Close job</button>`
      : `<button type="button" class="jchat-finish off" data-closeout-left="${total - done}">${JC_IC.check}Close job</button>`}`;
    return `<div class="jchat"><div class="jchat-bar"><button type="button" class="jchat-ib" data-back-job aria-label="Back to Jobs">${JC_IC.back}</button>${canManageEquip() ? `<button type="button" class="jchat-ib" data-jmore aria-label="Job options" aria-haspopup="menu">${JC_IC.more}</button>` : `<span class="jchat-ib" aria-hidden="true"></span>`}</div>
      <div class="jchat-hero"><div class="jchat-pic">${JC_IC.site}</div><h1>${esc(c.name)}</h1>
        <p>${esc(v.reference)}${v.sublocation ? " · " + esc(v.sublocation) : ""} · ${total} unit${total === 1 ? "" : "s"}</p>
        <p>${esc(fmtDate(when(v)))}${end}${v.priority && v.priority !== "normal" ? ` <span class="prio">${esc(v.priority)}</span>` : ""}</p>
        ${where ? `<p>${where}</p>` : ""}
        <span class="jchat-st">${esc(STAGES[stage][1])} · ${done} of ${total} done</span>${v._pending || v._pendingStatus ? ` <span class="pend-tag">● not sent</span>` : ""}${v._conflict ? ` <span class="pend-tag bad">⚠ check</span>` : ""}</div>
      <div class="jchat-notes">${vjobsBarHtml(x)}${quoteBarHtml(x.quote)}
      ${stage === "returned" ? `<div class="jd-review-notes">↩ <b>Reviewer notes:</b><br>${esc(v.review_notes)}</div>` : ""}</div>
      ${total > 0 ? todo + doneRows : `<div class="notice">No units added yet.<br>To add one, open <b>More</b> › <b>Add unit</b>.</div>`}
      ${finish}</div>`;
  }


  // ---------- Quotation (one per visit; saved on the phone first, then sent with the visit) ----------
  const QI = {
    plus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    layers: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/></svg>',
    doc: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    building: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 10h5a1 1 0 0 1 1 1v10M3 21h18M8 8h2M8 12h2M8 16h2"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
  };
  const peso = (n) => window.QuoteCalc.peso(n);
  const QSTATUS = { saved: ["Quotation Saved", "ok"], submitted: ["Quotation Submitted", "ok"], approved: ["Quotation Approved", "ok"], returned: ["Quotation Returned. Tap to revise", "warn"] };
  // "Name · 22 Dec, 4:10 PM": who made or last changed an entry, and when (saved on the phone at that moment, so it is right even when offline).
  const stampOf = (iso) => (iso ? new Date(iso).toLocaleString("en", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
  const whoWhen = (verb, name, iso) => `${verb} ${name || "Technician"}${iso ? " · " + stampOf(iso) : ""}`;
  function quoteWho(q) {
    if (!q) return "";
    const made = whoWhen("Created by", q.created_by_name, q.created_at), upd = q.updated_by_name && q.updated_at && q.updated_at !== q.created_at ? " · " + whoWhen("Updated by", q.updated_by_name, q.saved_at || q.updated_at) : "";
    return q.created_by_name || q.updated_by_name ? `<div class="sub" style="margin:-4px 2px 10px">${esc(made + upd)}</div>` : "";
  }
  function vjobsBarHtml(x) {
    const list = x.vjobs || []; if (!list.length) return "";
    const last = list[list.length - 1], pend = list.some((j) => j._pending);
    return `<button type="button" class="jd-qbar" data-vjobs="${esc(x.visit.id)}"><span class="jd-qchk">${QI.check}</span><b>${list.length} job${list.length > 1 ? "s" : ""} added</b>${pend ? `<small class="pend-tag">● not sent</small>` : ""}<span class="jd-qtot">${esc(last.created_by_name || "")}</span><span class="jd-qgo">›</span></button>`;
  }
  function quoteBarHtml(q) {
    if (!q) return "";
    const [label, tone] = QSTATUS[q.status] || QSTATUS.saved;
    return `<button type="button" class="jd-qbar ${tone}" data-quote="${esc(q.visit_id)}"><span class="jd-qchk">${QI.check}</span><b>${esc(label)}</b>${q._pending ? `<small class="pend-tag">● not sent</small>` : ""}<span class="jd-qtot">Total: <b>${esc(peso(q.total))}</b></span><span class="jd-qgo">›</span></button>` + quoteWho(q);
  }
  const quoteCfgOf = (setup) => { const c = setup.cfg || {}; return { bands: c.retainer_bands || [], retainer: c.retainer_terms || {}, one_time: c.one_time_terms || {} }; };
  const qNewLine = () => ({ id: null, item_id: "", name: "", qty: 1, unit_price: 0 });
  const qPrice = (Q, l) => { const it = Q.setup.prices.find((p) => p.id === l.item_id); return it ? Number(it.price) || 0 : Number(l.unit_price) || 0; };
  const qRead = (Q) => ({ type: Q.type, lines: (Q.sets[Q.type] || []).filter((l) => l.item_id).map((l) => ({ qty: l.qty, unit_price: qPrice(Q, l) })) });
  async function openQuote(visitId) {
    const x = (await air.view()).find((v) => v.visit.id === visitId); if (!x) return;
    const setup = await air.quoteSetup(), q = x.quote;
    st.quote = { visitId, type: q ? q.quote_type : "one_time", prepay: q ? Boolean(q.prepay) : false, remarks: q ? (q.remarks || "") : "", sets: { one_time: [], retainer: [] }, setup, msg: "" };
    if (q) st.quote.sets[q.quote_type] = (q.lines || []).map((l) => ({ id: l.id, item_id: l.item_id || "", name: l.name, qty: l.qty, unit_price: l.unit_price }));
    render();
  }
  function renderQuote(x) {
    saveBar.hidden = true;
    const Q = st.quote;
    if (!x) { st.quote = null; render(); return; }
    const v = x.visit, c = v.clients || {};
    const locked = isLocked(v) || (x.quote && x.quote.status === "approved");
    const items = Q.setup.prices.filter((p) => p.kind === Q.type);
    if (!Q.sets[Q.type].length) Q.sets[Q.type] = [qNewLine()];
    const lines = Q.sets[Q.type], cfg = quoteCfgOf(Q.setup);
    const { type, lines: cl } = qRead(Q), r = window.QuoteCalc.calc(type, cl, type === "retainer" && Q.prepay, cfg);
    const noSetup = !Q.setup.prices.length;
    const dis = locked ? "disabled" : "";
    const unpriced = lines.some((l) => l.item_id && qPrice(Q, l) === 0);
    const row = (l, i) => `<div class="q-row"><select class="q-sel" data-qsel="${i}" ${dis} aria-label="Service or item"><option value="">Select…</option>${items.map((it) => `<option value="${esc(it.id)}" ${l.item_id === it.id ? "selected" : ""}>${esc(it.name)}</option>`).join("")}${l.item_id && !items.some((it) => it.id === l.item_id) ? `<option value="${esc(l.item_id)}" selected>${esc(l.name)}</option>` : ""}</select>
      <div class="q-qty"><button type="button" data-qdec="${i}" ${dis} aria-label="Less">−</button><b>${l.qty}</b><button type="button" data-qinc="${i}" ${dis} aria-label="More">+</button></div>
      <div class="q-amt">${l.item_id ? esc(peso(l.qty * qPrice(Q, l))) : "—"}</div>
      <button type="button" class="q-del" data-qdel="${i}" ${dis} aria-label="Delete item">${QI.trash}</button></div>`;
    page.innerHTML = `<div class="q-hd"><button type="button" class="q-back" data-qback aria-label="Back">←</button><div>Quotation</div></div>
      <div class="q-client"><span class="q-bi">${QI.building}</span><div><b>${esc(c.name || "Client")}</b><small>${esc(v.reference || "")}</small></div></div>
      ${noSetup ? `<div class="notice">Quotation prices are not set up yet. Ask the manager to add them in Settings › Configuration on the website, then tap Sync.</div>` : ""}
      ${x.quote && x.quote.status === "returned" && x.quote.review_notes ? `<div class="jd-review-notes">↩ <b>Manager notes:</b><br>${esc(x.quote.review_notes)}</div>` : ""}
      <div class="q-lab">Quotation Type</div>
      <div class="q-types"><button type="button" class="q-type ${Q.type === "one_time" ? "on" : ""}" data-qtype="one_time" ${dis}>${Q.type === "one_time" ? QI.check : ""}One-time Service</button><button type="button" class="q-type ${Q.type === "retainer" ? "on" : ""}" data-qtype="retainer" ${dis}>${Q.type === "retainer" ? QI.check : ""}Retainer</button></div>
      <div class="q-lab">Items${Q.type === "retainer" ? ` <small>(units · price per unit per month)</small>` : ""}</div>
      <div class="q-items">${lines.map(row).join("")}</div>
      ${locked ? "" : `<button type="button" class="q-add" data-qadd>+ Add Item</button>`}
      ${unpriced ? `<div class="q-warn">An item has no price yet. Ask the manager to set it in Settings › Configuration.</div>` : ""}
      ${Q.type === "retainer" && !locked ? `<label class="q-prepay"><input type="checkbox" id="q-prepay" ${Q.prepay ? "checked" : ""}> <span>Client prepays the quarter (−${esc(String(cfg.retainer.prepay_discount_pct ?? 0))}%)</span></label>` : ""}
      ${Q.type === "retainer" && Q.prepay && locked ? `<div class="q-note">Quarterly prepay discount applied.</div>` : ""}
      <div class="q-sum"><div><span>Sub-total</span><b>${esc(peso(r.subtotal))}</b></div>
        <div><span>Discount (${esc(String(r.discount_pct))}%)</span><b>${esc(peso(r.band_discount))}</b></div>
        ${r.prepay_discount ? `<div><span>Quarterly prepay (${esc(String(r.prepay_pct))}%)</span><b>${esc(peso(r.prepay_discount))}</b></div>` : ""}
        ${r.minimum_adjust ? `<div><span>Minimum charge (${esc(peso(r.minimum))})</span><b>+${esc(peso(r.minimum_adjust))}</b></div>` : ""}
        <div class="q-total"><span>Total Amount</span><b>${esc(peso(r.total))}</b></div></div>
      <div class="q-lab">Remarks (Optional)</div>
      <textarea id="q-rem" class="q-rem" rows="3" placeholder="e.g. additional parts, notes, etc." ${dis}>${esc(Q.remarks)}</textarea>
      <div class="msg" id="q-msg" style="min-height:18px">${esc(Q.msg || (locked ? "This quotation can no longer be changed." : ""))}</div>
      ${locked ? "" : `<div class="q-bar"><button type="button" class="btn dark" id="q-save" ${noSetup ? "disabled" : ""}>${QI.doc.replace('width="18" height="18"', 'width="20" height="20"')} Save Quotation</button></div>`}`;
    wireQuote(x);
  }
  function wireQuote(x) {
    const Q = st.quote, lines = () => Q.sets[Q.type];
    const redraw = () => { Q.remarks = (document.getElementById("q-rem") || {}).value ?? Q.remarks; Q.msg = ""; const top = page.scrollTop; renderQuote(x); page.scrollTop = top; };
    page.querySelector("[data-qback]").onclick = () => { st.quote = null; render(); };
    page.querySelectorAll("[data-qtype]").forEach((b) => b.onclick = () => { Q.remarks = document.getElementById("q-rem").value; Q.type = b.dataset.qtype; Q.msg = ""; renderQuote(x); });
    page.querySelectorAll("[data-qsel]").forEach((el) => el.onchange = () => { const l = lines()[+el.dataset.qsel], it = Q.setup.prices.find((p) => p.id === el.value); l.item_id = el.value; l.name = it ? it.name : ""; l.unit_price = it ? Number(it.price) : 0; redraw(); });
    page.querySelectorAll("[data-qinc]").forEach((b) => b.onclick = () => { const l = lines()[+b.dataset.qinc]; l.qty = Math.min(99, l.qty + 1); redraw(); });
    page.querySelectorAll("[data-qdec]").forEach((b) => b.onclick = () => { const l = lines()[+b.dataset.qdec]; l.qty = Math.max(1, l.qty - 1); redraw(); });
    page.querySelectorAll("[data-qdel]").forEach((b) => b.onclick = () => { lines().splice(+b.dataset.qdel, 1); redraw(); });
    const add = page.querySelector("[data-qadd]"); if (add) add.onclick = () => { lines().push(qNewLine()); redraw(); };
    const pp = document.getElementById("q-prepay"); if (pp) pp.onchange = () => { Q.prepay = pp.checked; redraw(); };
    const save = document.getElementById("q-save");
    if (save) save.onclick = () => withBusy(save, "Saving…", async () => {
      const msg = document.getElementById("q-msg"), fail = (t) => { msg.style.color = "#b42318"; msg.textContent = t; };
      const picked = lines().filter((l) => l.item_id);
      if (!picked.length) { fail("Add at least one item before saving."); return; }
      const cfg = quoteCfgOf(Q.setup), prepay = Q.type === "retainer" && Q.prepay;
      const withPrice = picked.map((l) => ({ ...l, unit_price: qPrice(Q, l) }));
      const r = window.QuoteCalc.calc(Q.type, withPrice, prepay, cfg);
      try {
        await air.saveQuotation(Q.visitId, { quote_type: Q.type, prepay, remarks: document.getElementById("q-rem").value, lines: withPrice, subtotal: r.subtotal, discount_pct: r.discount_pct, discount_amount: r.discount_amount, minimum_adjust: r.minimum_adjust, total: r.total });
      } catch (e) { fail(e.message || "Could not save the quotation."); return; }
      st.quote = null;
      toast("Quotation saved."); render();
    });
  }

  function reviewView(visits) {
    const inReview = visits.filter(x => x.visit.state === "review");
    if (!inReview.length) return pageHd("Review", "Reports waiting for approval") + `<div class="notice">No reports waiting for review. ✅</div>`;
    return pageHd("Review", "Reports waiting for approval") + `<div class="job-list">${inReview.map((x) => jobCardHtml(x, true)).join("")}</div>`;
  }

  function reviewDetailView(x) {
    const done = doneCount(x), total = x.jobs.length, v = x.visit;
    const unitRows = x.jobs.map(j => `<div class="rv-unit">
      <div class="rv-unit-name">${esc(j.equipment?.name)} <span>${jobDone(j) ? "✅" : "⏳"}</span></div>
      <div class="rv-unit-sub">···${esc(String(j.equipment?.serial_number || "").slice(-4))} · ${esc(j.equipment?.sublocations?.name || "—")}</div>
      ${unitFindingsReadonly(x, j)}
    </div>`).join("");
    const finds = visitNotesLegacy(x);
    return `<button class="back" data-back-review>← Review Queue</button>
      <div class="jd-hd">
        <div class="jd-client">${esc(v.clients?.name)}</div>
        <div class="jd-ref">${esc(v.reference)} · ${esc(v.sublocation || "—")}</div>
        <div class="jd-time">🧑‍🔧 ${esc(v.technician_name || "—")}</div>
        <div class="jd-status-row">${statusBadge(v)} <span class="jd-progress">${done}/${total} units completed</span></div>
      </div>
      ${histCompareHtml(d, prev, unitId)}
      ${st.user ? `<button type="button" class="btn teal jd-addeq" data-goadd="${esc(v.id)}">+ Add Equipment</button>` : ""}
      <div class="rv-units">${unitRows}</div>
      ${finds}
      ${v.state === "review" ? `<div class="rv-notes-wrap">
        <label class="rv-notes-label">Notes for technician (optional — leave blank to approve)</label>
        <textarea id="rv-notes" class="rv-notes-input" placeholder="e.g. Missing Outdoor OFF readings…"></textarea>
      </div>
      <div class="rv-actions">
        <button class="btn" data-return-job="${esc(v.id)}">↩ Return</button>
        <button class="btn teal" data-approve-job="${esc(v.id)}">✅ Approve</button>
      </div>` : ""}`;
  }

  // Settings (More tab): a simple list, one row per thing.
  const setSvg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SET_IC = {
    job: '<path d="M12 5v14M5 12h14"/>',
    unit: '<rect x="3" y="6" width="18" height="9" rx="2"/><path d="M7 11h10M8 19v-1M12 20v-2M16 19v-1"/>',
    quote: '<path d="M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6"/>',
    visit: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/>',
    sync: '<path d="M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8M18 2v4h-4M6 22v-4h4"/>',
    auto: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  };
  const setText = (title, sub) => `<span class="st-tx"><b>${title}</b><small>${sub}</small></span>`;
  const setRow = (attrs, icon, title, sub, end = "") => `<button type="button" class="st-row" ${attrs}><span class="st-ic">${setSvg(SET_IC[icon])}</span>${setText(title, sub)}${end}</button>`;
  const GO = '<span class="st-go" aria-hidden="true">›</span>';
  function moreView(visits) {
    const roleLabel = { tech: "Technician", senior_tech: "Senior Technician", manager: "Manager" }[st.user?.role] || "Technician";
    const name = st.user?.name || "—";
    const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
    const s = air.status(), cs = air.conflicts(), on = st.auto !== false;
    const last = s.lastSyncedAt ? new Date(s.lastSyncedAt).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "Not yet";
    const note = s.detail || (s.code === "synced" ? "" : s.label);
    const confl = cs.map((c) => {
      const what = c.type === "line" ? lineInfo(visits, c.lineId) : c.type === "visit" ? "Visit findings" : c.type === "photo" ? "Photo" : c.type === "job" ? "Unit findings" + (c.name ? " — " + c.name : "") : c.type === "jobdone" ? "Unit marked done" : "Visit status";
      const both = c.kind === "changed";
      return `<div class="cf"><div class="cf-t">${esc(what)}</div><div class="cf-m">${esc(c.message || "")}</div>
        ${both ? `<div class="cf-v"><span>Mine</span> ${esc(shown(c.mine))}</div><div class="cf-v"><span>Website</span> ${esc(shown(c.theirs))}</div>` : ""}
        <div class="cf-b">${both ? `<button class="btn" data-resolve="${esc(c.opId)}" data-choice="mine">Keep mine</button><button class="btn" data-resolve="${esc(c.opId)}" data-choice="theirs">Use website's</button>`
          : `<button class="btn" data-resolve="${esc(c.opId)}" data-choice="theirs">Discard my change</button>`}</div></div>`;
    }).join("");
    return `<div class="st-page"><div class="st-head">Settings</div>
      <div class="st-me"><span class="st-av">${esc(initials)}</span>${setText(esc(name), esc([roleLabel, st.user?.email].filter(Boolean).join(" · ")))}</div>
      ${confl ? `<div class="cf-list"><div class="cf-hd">Needs your decision</div>${confl}</div>` : ""}
      <div class="st-sec">Job tools</div>
      ${canConcern() ? setRow('data-newconcern="1"', "job", "Add job", "Client, technicians and schedule", GO) : setRow('data-tool="job"', "job", "Add job", "Choose the client job first", GO)}
      ${st.user ? setRow('data-tool="unit"', "unit", "Add unit", "Choose the client job first", GO) : ""}
      ${setRow('data-tool="quote"', "quote", "Quotation", "Choose the client job first", GO)}
      <div class="st-sec">App</div>
      ${setRow('id="sync-now"', "sync", "Sync now", `${esc(s.label)} · ${esc(last)}${s.pending ? ` · ${s.pending} waiting` : ""}${note && note !== s.label ? `<br>${esc(note)}` : ""}`, GO)}
      <label class="st-row"><span class="st-ic">${setSvg(SET_IC.auto)}</span>${setText("Automatic sync", on ? "Send changes and get new visits" : "Off. Tap Sync now to send changes.")}<input type="checkbox" class="st-sw" id="set-auto" ${on ? "checked" : ""}></label>
      ${setRow('id="set-pw-open" aria-expanded="false"', "lock", "Change password", "Update your sign-in password", GO)}
      <div class="set-pw" id="set-pw-box" hidden><input type="password" id="set-pw" autocomplete="new-password" placeholder="New password (8+ characters)" aria-label="New password"><button class="btn" id="set-pw-go">Update password</button><div class="msg" id="set-msg"></div></div>
      <div class="st-row"><span class="st-ic">${setSvg(SET_IC.about)}</span>${setText("About", "AirLogic v1.2")}</div>
      ${setRow('id="logout-btn"', "out", "Sign out", "You will need to sign in again").replace('class="st-row"', 'class="st-row st-out"')}
    </div>`;
  }

  // Job tools on Settings: pick the client job, then open the same screen the job page opens.
  function pickJob(tool) {
    closeSheet();
    const title = { job: "Add job", unit: "Add unit", quote: "Quotation" }[tool];
    const list = lastVisits.filter((x) => tool !== "job" || !isLocked(x.visit)).sort((a, b) => (isLocked(a.visit) - isLocked(b.visit)) || String(when(a.visit) || "").localeCompare(String(when(b.visit) || "")));
    const wrap = document.createElement("div");
    wrap.id = "hist-sheet"; wrap.className = "sheet-wrap";
    wrap.innerHTML = `<div class="sheet-back" data-close-sheet></div><div class="sheet" role="dialog" aria-label="${title}: choose the client job"><div class="sheet-grip"></div>
      <div class="sheet-hd"><b>${title}</b><button class="sheet-x" data-close-sheet aria-label="Close">✕</button></div>
      <div class="sheet-meta">Choose the client job</div>
      <input class="u-search st-find" type="search" placeholder="Search client or job number" aria-label="Search client or job number" autocomplete="off" enterkeyhint="search">
      <div class="st-none" hidden>No matching job.</div>
      <div class="sheet-body st-list">${list.map((x) => `<button type="button" class="st-pick" data-pick="${esc(x.visit.id)}" data-find="${esc([x.visit.clients?.name, x.visit.reference, x.visit.clients?.address, fmtDate(when(x.visit))].filter(Boolean).join(" ").toLowerCase())}"><b>${esc(x.visit.clients?.name || "Client")}</b><small>${esc(x.visit.reference || "")} · ${esc(fmtDate(when(x.visit)))}</small>${statusBadge(x.visit)}</button>`).join("") || `<div class="notice">No open jobs on this phone.</div>`}</div></div>`;
    document.querySelector(".app").appendChild(wrap);
    wireSheetSwipe(wrap);
    wrap.querySelector(".st-find").oninput = (e) => {
      const t = e.target.value.trim().toLowerCase(); let n = 0;
      wrap.querySelectorAll("[data-pick]").forEach((b) => { b.hidden = !b.dataset.find.includes(t); if (!b.hidden) n++; });
      wrap.querySelector(".st-none").hidden = n > 0;
    };
    wrap.querySelectorAll("[data-close-sheet]").forEach((b) => b.onclick = () => closeSheet(true));
    wrap.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => {
      const id = b.dataset.pick;
      closeSheet();   // st.tab / st.jobId stay as they are: closing the tool returns to the page it was opened from
      if (tool === "quote") { openQuote(id); return; }
      if (tool === "job") st.vjobs = { visitId: id, edit: null };
      else st.addEq = { visitId: id, mode: "saved", data: null };
      render();
    });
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
          data-vunit="${esc(vi)}:${esc(ji)}">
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

  // History tab: pick a client, search, filter by room, tap a unit to see its past visits, tap a visit to open its report.
  const PAST = ["review", "approved", "invoiced", "closed"];
  // How many finished visits each unit has had and when the latest was. Only real saved visits are counted.
  async function fetchUnitVisitCounts(ids) {
    if (!navigator.onLine || !ids.length) return null;
    const counts = {}, last = {}, past = {};
    for (let i = 0; i < ids.length; i += 40) {
      const { data, error } = await sb.from("service_jobs").select("equipment_id, service_visits(id, state, visit_date, reference)").in("equipment_id", ids.slice(i, i + 40)).limit(5000);
      if (error) return null;
      (data || []).forEach((j) => {
        const v = j.service_visits;
        if (!v || !PAST.includes(v.state)) return;
        counts[j.equipment_id] = (counts[j.equipment_id] || 0) + 1;
        (past[j.equipment_id] = past[j.equipment_id] || []).push({ id: v.id, d: v.visit_date, ref: v.reference });
        if (v.visit_date && (!last[j.equipment_id] || new Date(v.visit_date) > new Date(last[j.equipment_id]))) last[j.equipment_id] = v.visit_date;
      });
    }
    ids.forEach((id) => { counts[id] = counts[id] || 0; if (!(id in last)) last[id] = null; past[id] = past[id] || []; });
    await kvSet("unitVisits", { ...((await kvGet("unitVisits")) || {}), ...past });
    await kvSet("unitCounts", { ...((await kvGet("unitCounts")) || {}), ...counts });
    await kvSet("unitLast", { ...((await kvGet("unitLast")) || {}), ...last });
    return { counts, last, past };
  }
  const visitsLabel = (n) => (n == null ? "…" : n === 0 ? "No visits yet" : `${n} ${n === 1 ? "visit" : "visits"}`);
  const fmtDay = (s) => { const d = s ? new Date(s) : null; return d && !isNaN(d) ? d.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" }) : ""; };
  const HI = {
    ac: JI('<rect x="3" y="5" width="18" height="9" rx="2.5"/><path d="M7 17.5h10M9 20.5h6"/>'),
    chev: JI('<path d="m9 6 6 6-6 6"/>'),
    person: JI('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.8 3-6 7-6s7 2.2 7 6"/>'),
  };
  // A visit's status as the technician sees it. "closed" visits are finished and paid, so they read as Completed.
  const histStatus = (v) => (v.state === "closed" ? ["s-done", "Completed"] : STAGES[stageOf(v)]);

  // Units for the History tab: the downloaded registry, or the units on the phone's visits if it has not downloaded yet.
  function historyUnits(visits, registry) {
    if (registry && registry.length) return registry.map((e) => ({ eq: e, client: e.clients?.name || "Unknown client", sub: e.sublocations?.name || "Unassigned" }));
    const seen = new Map();
    visits.forEach((x) => x.jobs.forEach((j) => { const e = j.equipment; if (e?.id && !seen.has(e.id)) seen.set(e.id, { eq: e, client: x.visit.clients?.name || "Unknown client", sub: e.sublocations?.name || "Unassigned" }); }));
    return [...seen.values()];
  }
  const histHit = (u, q) => [u.eq.name, u.eq.model, u.eq.serial_number, u.eq.equipment_brands?.name].some((s) => String(s || "").toLowerCase().includes(q));
  const histServe = (eq) => (eq.serial_number ? "···" + String(eq.serial_number).slice(-4) : eq.model || "No serial number");

  const HX = {
    clock: JI('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v4h4M12 8v4.5l3 1.8"/>'),
    site: JI('<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3"/>'),
    down: JI('<path d="m6 9 6 6 6-6"/>'),
    search: JI('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'),
    filter: JI('<path d="M4 5h16l-6 7v6l-4 2v-8z"/>'),
    pin: JI('<path d="M12 21s-7-6-7-11.5a7 7 0 0 1 14 0C19 15 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    doc: JI('<path d="M6 3h9l3 3v15H6zM9 11h6M9 15h6"/>'),
  };
  const nUnits = (n) => `${n} ${n === 1 ? "Unit" : "Units"}`;
  const histName = (eq) => [eq.equipment_brands?.name, eq.model].filter(Boolean).join(" ") || eq.name || "Unit";
  const histSN = (eq) => "SN: " + (eq.serial_number ? String(eq.serial_number).slice(-4) : "—");
  // Past visits of one unit: what was last downloaded, plus finished visits already on this phone.
  const unitPast = (d, id) => {
    const m = new Map((d.info.past?.[id] || []).map((v) => [v.id, v]));
    d.phone.forEach((x) => { if (PAST.includes(x.visit.state) && x.jobs.some((j) => j.equipment?.id === id)) m.set(x.visit.id, { id: x.visit.id, d: x.visit.visit_date, ref: x.visit.reference }); });
    return [...m.values()];
  };
  const inRange = (date) => {
    if (!st.histFrom && !st.histTo) return true;
    if (!date) return false;
    const day = ymd(new Date(date));
    return (!st.histFrom || day >= st.histFrom) && (!st.histTo || day <= st.histTo);
  };
  const histFilterCount = () => (st.histSub ? 1 : 0) + (st.histFrom || st.histTo ? 1 : 0);

  // Which client is showing, and what its search and filters leave.
  function histState(d) {
    const clients = [...new Set(d.units.map((u) => u.client))].sort((a, b) => a.localeCompare(b));
    // Clients that have service history come first, so the screen opens on a site that has something to show.
    const withHistory = (c) => d.units.filter((u) => u.client === c && (d.info.counts?.[u.eq.id] || 0) > 0).length;
    clients.sort((a, b) => withHistory(b) - withHistory(a) || a.localeCompare(b));
    const cur = clients.includes(st.histClient) ? st.histClient : clients[0];
    const mineAll = d.units.filter((u) => u.client === cur);
    const subs = [...new Set(mineAll.map((u) => u.sub))].sort((a, b) => a.localeCompare(b));
    if (st.histSub && !subs.includes(st.histSub)) st.histSub = null;
    const q = String(st.histQ || "").trim().toLowerCase();
    return { clients, cur, mineAll, subs, sub: st.histSub, q };
  }
  function histUnitRow(d, eq) {
    const type = eq.equipment_categories?.name || "";
    return `<button type="button" class="hx-row" data-hist-unit="${esc(eq.id)}"><span class="hx-ic">${HI.ac}</span>
      <span class="hx-main"><b>${esc(histName(eq))}</b><small>${esc([type, histSN(eq)].filter(Boolean).join(" · "))}</small></span>
      <span class="hx-go">${HI.chev}</span></button>`;
  }
  function histEquipmentHtml(d, s) {
    let mine = s.mineAll;
    if (s.sub) mine = mine.filter((u) => u.sub === s.sub);
    if (s.q) mine = mine.filter((u) => histHit(u, s.q));
    if (st.histFrom || st.histTo) mine = mine.filter((u) => unitPast(d, u.eq.id).some((v) => inRange(v.d)) || inRange(d.info.last?.[u.eq.id]));
    // Same search in the other clients, so a unit that lives somewhere else is easy to find.
    let other = "";
    if (s.q) {
      const by = new Map();
      d.units.filter((u) => u.client !== s.cur && histHit(u, s.q)).forEach((u) => by.set(u.client, (by.get(u.client) || 0) + 1));
      if (by.size) other = `<div class="h-other">Also found in: ${[...by].map(([c, n]) => `<button class="h-goto" data-hist-goto="${esc(c)}">${esc(c)} (${n})</button>`).join("")}</div>`;
    }
    if (!mine.length) return `<div class="notice">${s.q ? `No equipment matches “${esc(st.histQ.trim())}”.` : "No equipment for these filters."}</div>${other}`;
    const bySub = new Map();
    mine.forEach((u) => { if (!bySub.has(u.sub)) bySub.set(u.sub, []); bySub.get(u.sub).push(u); });
    const names = [...bySub.keys()].sort((a, b) => a.localeCompare(b));
    // While searching or filtering every group is open, so no match is hidden; otherwise the first one is.
    const narrowed = s.q || histFilterCount();
    const isOpen = (sub) => (narrowed ? !st.histShut.includes(sub) : st.histOpen ? st.histOpen.includes(sub) : sub === names[0]);
    return names.map((sub) => {
      const list = bySub.get(sub).sort((a, b) => histName(a.eq).localeCompare(histName(b.eq), undefined, { numeric: true }) || String(a.eq.serial_number || "").localeCompare(String(b.eq.serial_number || "")));
      const open = isOpen(sub);
      return `<section class="hx-grp${open ? " open" : ""}"><button type="button" class="hx-grp-hd" data-hist-grp="${esc(sub)}" aria-expanded="${open}"><span class="hx-pin">${HX.pin}</span><b>${esc(sub)}</b><span class="hx-count">${nUnits(list.length)}</span><span class="hx-caret">${HX.down}</span></button>
        ${open ? `<div class="hx-rows">${list.map((u) => histUnitRow(d, u.eq)).join("")}</div>` : ""}</section>`;
    }).join("") + other;
  }
  // Past visits of the selected client, newest first, built from its units' visit records.
  function histVisitList(d, s) {
    const by = new Map();
    s.mineAll.forEach((u) => unitPast(d, u.eq.id).forEach((v) => {
      if (!by.has(v.id)) by.set(v.id, { ...v, units: [] });
      by.get(v.id).units.push(u);
    }));
    return [...by.values()].filter((v) => inRange(v.d)
      && (!s.sub || v.units.some((u) => u.sub === s.sub))
      && (!s.q || v.units.some((u) => histHit(u, s.q)) || String(v.ref || "").toLowerCase().includes(s.q)))
      .sort((a, b) => new Date(b.d || 0) - new Date(a.d || 0));
  }
  function histVisitsHtml(d, s) {
    const list = histVisitList(d, s);
    if (!list.length) {
      const why = s.q || histFilterCount() ? "No visits match." : d.loading ? "Loading visits…" : !navigator.onLine && !d.info.past ? "Connect to the internet once to download the visit history." : "No past visits for this client yet.";
      return `<div class="notice">${why}</div>`;
    }
    return `<div class="hx-grp">${list.map((v) => {
      const locs = [...new Set(v.units.map((u) => u.sub))].sort((a, b) => a.localeCompare(b));
      return `<button type="button" class="hx-row hx-visit" data-hist-open="${esc(v.id)}"><span class="hx-ic">${JIC.cal}</span>
        <span class="hx-main"><b>${esc(fmtDay(v.d) || "Date not recorded")}</b><small>${esc(locs.join(", "))}</small></span>
        <span class="hx-badge">${nUnits(v.units.length)}</span><span class="hx-go">${HI.chev}</span></button>`;
    }).join("")}</div>`;
  }
  const histListHtml = (d, s) => (st.histView === "visits" ? histVisitsHtml(d, s) : histEquipmentHtml(d, s));
  function historyView(visits, info, registry) {
    const d = (st.histData = { units: historyUnits(visits, registry), info: info || {}, phone: visits, loading: navigator.onLine && !st.histFetched });
    if (!d.units.length) return `<div class="notice">No units on this phone yet. Connect to the internet and tap <b>Download</b>.</div>`;
    const s = histState(d);
    const tab = (id, label, ic) => `<button type="button" role="tab" class="hx-tab${st.histView === id ? " on" : ""}" aria-selected="${st.histView === id}" data-hist-view="${id}">${ic}${label}</button>`;
    return `<div class="hx">
      <div class="hx-hd"><span class="hx-hic">${HX.clock}</span><div><h1>History</h1><p>Service history per equipment</p></div></div>
      <div class="hx-tabs" role="tablist">${tab("equipment", "Equipment", HI.ac)}${tab("visits", "Visits", JIC.cal)}</div>
      <div class="hx-top">
        <button type="button" class="hx-client" data-hist-client aria-haspopup="dialog"><span class="hx-cic">${HX.site}</span><b>${esc(s.cur)}</b><span class="hx-count">${nUnits(s.mineAll.length)}</span><span class="hx-caret">${HX.down}</span></button>
        <div class="hx-find"><label class="hx-search">${HX.search}<input id="h-search" type="search" placeholder="${st.histView === "visits" ? "Search visits…" : "Search equipment…"}" aria-label="Search brand, model or serial number" autocomplete="off" enterkeyhint="search" value="${esc(st.histQ || "")}"></label>
          <button type="button" class="hx-filter${histFilterCount() ? " on" : ""}" data-hist-filter aria-label="Filter by location and date">${HX.filter}<i ${histFilterCount() ? "" : "hidden"}>${histFilterCount()}</i></button></div>
      </div>
      <div class="hx-list" id="h-list">${histListHtml(d, s)}</div></div>`;
  }
  // Redraw only the list (and the filter mark), so the search box keeps the keyboard.
  function histRepaint() {
    const d = st.histData, box = document.getElementById("h-list"); if (!d || !box) return;
    const s = histState(d), top = box.scrollTop;
    box.innerHTML = histListHtml(d, s);
    box.scrollTop = top;
    const f = page.querySelector("[data-hist-filter]"), n = histFilterCount();
    if (f) { f.classList.toggle("on", n > 0); const i = f.querySelector("i"); i.hidden = !n; i.textContent = n; }
    wireHistList();
  }
  const histTop = () => { st.histScroll = 0; const box = document.getElementById("h-list"); if (box) box.scrollTop = 0; };
  function histPickClient(name) { st.histClient = name; st.histSub = null; st.histOpen = null; st.histShut = []; st.histScroll = 0; render(); }
  function wireHistList() {
    const keepClient = () => { st.histClient = histState(st.histData).cur; };   // a later refresh must not jump to another client
    page.querySelectorAll("[data-hist-unit]").forEach((b) => b.onclick = () => { keepClient(); openUnitSheet(lastVisits, b.dataset.histUnit); });
    page.querySelectorAll("[data-hist-open]").forEach((b) => b.onclick = () => { keepClient(); st.histReport = { visit: b.dataset.histOpen, unit: null }; render(); });
    page.querySelectorAll("[data-hist-grp]").forEach((b) => b.onclick = () => {
      keepClient();
      const sub = b.dataset.histGrp, open = b.getAttribute("aria-expanded") === "true";
      const shown = [...page.querySelectorAll('[data-hist-grp][aria-expanded="true"]')].map((x) => x.dataset.histGrp);
      if (histState(st.histData).q || histFilterCount()) st.histShut = open ? [...st.histShut, sub] : st.histShut.filter((x) => x !== sub);
      else st.histOpen = open ? shown.filter((x) => x !== sub) : [...shown, sub];
      histRepaint();
    });
    page.querySelectorAll("[data-hist-goto]").forEach((b) => b.onclick = () => histPickClient(b.dataset.histGoto));
  }
  // A small bottom sheet used by the client selector and the filter button.
  function histSheet(title, inner) {
    closeSheet();
    const wrap = document.createElement("div");
    wrap.id = "hist-sheet"; wrap.className = "sheet-wrap";
    wrap.style.bottom = (nav.hidden ? 0 : nav.offsetHeight) + "px";
    wrap.innerHTML = `<div class="sheet-back" data-close-sheet></div><div class="sheet" role="dialog" aria-label="${title}"><div class="sheet-grip"></div>
      <div class="sheet-hd"><b>${title}</b><button class="sheet-x" data-close-sheet aria-label="Close">✕</button></div>${inner}</div>`;
    document.querySelector(".app").appendChild(wrap);
    wrap.querySelectorAll("[data-close-sheet]").forEach((b) => b.onclick = () => closeSheet(true));
    wireSheetSwipe(wrap);
    return wrap;
  }
  function histClientSheet() {
    const d = st.histData, s = histState(d);
    const wrap = histSheet("Choose client", `<input class="u-search st-find" type="search" placeholder="Search client" aria-label="Search client" autocomplete="off" enterkeyhint="search">
      <div class="st-none" hidden>No matching client.</div>
      <div class="sheet-body">${s.clients.map((c) => `<button type="button" class="hx-opt${c === s.cur ? " on" : ""}" data-hc="${esc(c)}"><b>${esc(c)}</b><span class="hx-count">${nUnits(d.units.filter((u) => u.client === c).length)}</span></button>`).join("")}</div>`);
    wrap.querySelector(".st-find").oninput = (e) => {
      const t = e.target.value.trim().toLowerCase(); let n = 0;
      wrap.querySelectorAll("[data-hc]").forEach((b) => { b.hidden = !b.dataset.hc.toLowerCase().includes(t); if (!b.hidden) n++; });
      wrap.querySelector(".st-none").hidden = n > 0;
    };
    wrap.querySelectorAll("[data-hc]").forEach((b) => b.onclick = () => { closeSheet(); histPickClient(b.dataset.hc); });
  }
  function histFilterSheet() {
    const s = histState(st.histData); st.histClient = s.cur;
    const chip = (val, label) => `<button type="button" class="ur-chip${(st.histSub || "") === val ? " on" : ""}" data-hf-sub="${esc(val)}">${esc(label)}</button>`;
    const wrap = histSheet("Filter", `<div class="sheet-body"><div class="sheet-title">Location</div><div class="hx-chips">${chip("", "All")}${s.subs.map((x) => chip(x, x)).join("")}</div>
      <div class="sheet-title">${st.histView === "visits" ? "Visit date" : "Service date"}</div>
      <div class="hx-dates"><label>From<input type="date" id="hf-from" value="${esc(st.histFrom)}"></label><label>To<input type="date" id="hf-to" value="${esc(st.histTo)}"></label></div>
      <button type="button" class="hx-clear" id="hf-clear">Clear filters</button></div>`);
    const apply = () => { st.histShut = []; histTop(); histRepaint(); };
    const chips = () => wrap.querySelectorAll("[data-hf-sub]").forEach((b) => b.classList.toggle("on", b.dataset.hfSub === (st.histSub || "")));
    wrap.querySelectorAll("[data-hf-sub]").forEach((b) => b.onclick = () => { st.histSub = b.dataset.hfSub || null; chips(); apply(); });
    const from = wrap.querySelector("#hf-from"), to = wrap.querySelector("#hf-to");
    const dates = (fromChanged) => {
      st.histFrom = from.value; st.histTo = to.value;
      if (st.histFrom && st.histTo && st.histFrom > st.histTo) { if (fromChanged) st.histTo = st.histFrom; else st.histFrom = st.histTo; from.value = st.histFrom; to.value = st.histTo; }
      apply();
    };
    from.onchange = () => dates(true); to.onchange = () => dates(false);
    wrap.querySelector("#hf-clear").onclick = () => { st.histSub = null; st.histFrom = st.histTo = ""; from.value = to.value = ""; chips(); apply(); };
  }
  function wireHistory() {
    const box = document.getElementById("h-list"); if (!box) return;
    wireHistList();
    box.scrollTop = st.histScroll || 0;
    box.onscroll = () => { st.histScroll = box.scrollTop; };
    page.querySelectorAll("[data-hist-view]").forEach((b) => b.onclick = () => { if (st.histView === b.dataset.histView) return; st.histView = b.dataset.histView; st.histClient = histState(st.histData).cur; st.histScroll = 0; render(); });
    const c = page.querySelector("[data-hist-client]"); if (c) c.onclick = histClientSheet;
    const f = page.querySelector("[data-hist-filter]"); if (f) f.onclick = histFilterSheet;
    const q = document.getElementById("h-search");
    if (q) q.oninput = () => { st.histQ = q.value; st.histShut = []; histTop(); histRepaint(); };
  }

  // ---- Bottom sheet: one unit's past service visits ----
  function closeSheet(animate) {
    const w = document.getElementById("hist-sheet"); if (!w) return;
    if (!animate) { w.remove(); return; }
    w.id = "";   // a new sheet may open while this one slides away
    const s = w.querySelector(".sheet"), b = w.querySelector(".sheet-back");
    if (s) { s.style.animation = "none"; s.style.transition = "transform var(--ds-dur-tab) var(--ds-ease-in)"; s.style.transform = "translateY(100%)"; }
    if (b) { b.style.animation = "none"; b.style.transition = "opacity var(--ds-dur-tab) var(--ds-ease)"; b.style.opacity = "0"; }
    setTimeout(() => w.remove(), 220);
  }
  // Drag the sheet down to close it. Only starts when the list inside is scrolled to the top, so scrolling visits still works.
  function wireSheetSwipe(wrap) {
    const sheet = wrap.querySelector(".sheet"), body = wrap.querySelector(".sheet-body");
    let y0 = null, dy = 0;
    sheet.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { y0 = null; return; }
      if (body.contains(e.target) && body.scrollTop > 0) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      if (dy > 0) { sheet.style.transition = "none"; sheet.style.transform = `translateY(${dy}px)`; if (e.cancelable) e.preventDefault(); }
    }, { passive: false });
    const end = () => {
      if (y0 == null) return; y0 = null;
      if (dy > 90 || dy > sheet.offsetHeight * 0.3) closeSheet(true);
      else { sheet.style.transition = "transform .18s ease"; sheet.style.transform = ""; }
    };
    sheet.addEventListener("touchend", end); sheet.addEventListener("touchcancel", end);
  }
  async function openUnitSheet(visits, equipId) {
    closeSheet();
    let eq = null, sub = "";
    const reg = (await kvGet("registry")) || [];
    const hit = reg.find((e) => e.id === equipId);
    if (hit) { eq = hit; sub = hit.sublocations?.name || ""; }
    else for (const x of visits) for (const j of x.jobs) if (j.equipment?.id === equipId) { eq = j.equipment; sub = j.equipment?.sublocations?.name || ""; break; }
    if (!eq) return;
    const wrap = document.createElement("div");
    wrap.id = "hist-sheet"; wrap.className = "sheet-wrap";
    wrap.style.bottom = (nav.hidden ? 0 : nav.offsetHeight) + "px";
    const fact = (ic, label, val) => `<div class="us-fact"><span class="us-fic">${ic}</span><small>${esc(label)}</small><b>${esc(val || "—")}</b></div>`;
    const model = [eq.equipment_brands?.name, eq.model].filter(Boolean).join(" ");
    wrap.innerHTML = `<div class="sheet-back" data-close-sheet></div><div class="sheet" role="dialog" aria-label="Equipment history for ${esc(eq.name)}"><div class="sheet-grip"></div>
      <div class="sheet-hd"><div class="us-title"><b>${esc(eq.name)}</b>${model ? `<small>${esc(model)}</small>` : ""}</div><button class="sheet-x" data-close-sheet aria-label="Close">✕</button></div>
      <div class="us-sn"><span>Serial number</span><b>${esc(eq.serial_number || "—")}</b></div>
      <div class="us-facts">${fact(HI.ac, "Aircon Type", eq.equipment_categories?.name)}${fact(JIC.cal, "Install Year", eq.install_year)}${fact(HX.pin, "Location", sub)}</div>
      <div class="sheet-title">Service History</div>
      <div class="sheet-body" id="sheet-body">${skeletonHTML}</div></div>`;
    document.querySelector(".app").appendChild(wrap);
    wrap.querySelectorAll("[data-close-sheet]").forEach((b) => b.onclick = () => closeSheet(true));
    wireSheetSwipe(wrap);
    const body = document.getElementById("sheet-body");
    try {
      const logs = await fetchUnitServiceLog(equipId);
      if (!document.getElementById("hist-sheet")) return;
      if (logs === null) { body.innerHTML = `<div class="notice">Service history needs an internet connection.</div>`; return; }
      const list = logs.filter((j) => j.service_visits).sort((a, b) => new Date(b.service_visits.visit_date || 0) - new Date(a.service_visits.visit_date || 0));
      if (!list.length) { body.innerHTML = `<div class="notice">No service history for this unit yet.</div>`; return; }
      const short = (t) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > 110 ? t.slice(0, 107) + "…" : t; };
      body.innerHTML = list.map((j) => {
        const v = j.service_visits, d = v.visit_date ? new Date(v.visit_date) : null;
        const when = d && !isNaN(d) ? d.toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "Asia/Manila" }) : "Date not recorded";
        const what = short(j.work_done || j.tech_notes || v.work_done || v.service_details) || "Service visit";
        return `<div class="us-hrow"><b>${esc(when)}</b><span>${esc(what)}</span></div>`;
      }).join("");
    } catch (e) { if (document.getElementById("sheet-body")) document.getElementById("sheet-body").innerHTML = `<div class="notice">Could not load the service history.</div>`; }
  }

  // ---- A past service report, read-only, loaded from the saved visit ----
  async function fetchReport(id) {
    if (!navigator.onLine) return { offline: true };
    let r = await sb.from("service_visits").select("id,reference,visit_date,state,dispatch_status,sublocation,technician_name,customer_concern,clients(name,address)").eq("id", id).maybeSingle();
    if (r.error) r = await sb.from("service_visits").select("id,reference,visit_date,state,sublocation,technician_name,clients(name,address)").eq("id", id).maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) return { visit: null };
    const JB = "id,visit_id,equipment(id,name,model,serial_number,sublocations(name)),checklist_lines(id,key,label,value,section)";
    let jr = null;
    for (const cols of [JB + ",tech_notes,work_done,diagnosis,work_performed,recommendations", JB + ",tech_notes,work_done", JB]) {
      jr = await sb.from("service_jobs").select(cols).eq("visit_id", id);
      if (!jr.error) break;
    }
    if (jr.error) throw jr.error;
    let pr = await sb.from("service_report_photos").select("id,job_id,image").eq("visit_id", id).order("created_at").limit(24);
    if (pr.error) pr = await sb.from("service_report_photos").select("id,image").eq("visit_id", id).order("created_at").limit(24);
    return { visit: r.data, jobs: jr.data || [], photos: pr.error ? [] : pr.data || [] };
  }
  function histReadings(j) {
    const got = (j.checklist_lines || []).filter((c) => rdKeep(c) && c.value != null && String(c.value).trim() !== "");
    if (!got.length) return `<div class="rv-unit-find muted">No readings recorded for this unit.</div>`;
    const by = new Map();
    got.forEach((c) => { const s = rdSection(c); if (!by.has(s)) by.set(s, []); by.get(s).push(c); });
    const order = [...RD_SECTIONS.filter((s) => by.has(s)), ...[...by.keys()].filter((s) => !RD_SECTIONS.includes(s))];
    return `<details class="rv-rd"><summary>Readings recorded (${got.length})</summary>${order.map((s) => `<div class="rv-rd-sec">${esc(s)}</div>` +
      by.get(s).sort((a, b) => keyNo(a) - keyNo(b)).map((c) => `<div class="rv-rd-row"><span>${esc(c.label)}</span><b>${esc(c.value)}</b></div>`).join("")).join("")}</details>`;
  }
  async function fetchPrevReport(unit, curId) {
    try {
      const logs = await fetchUnitServiceLog(unit); if (!logs) return null;
      const list = logs.filter((j) => j.service_visits).sort((a, b) => new Date(b.service_visits.visit_date || 0) - new Date(a.service_visits.visit_date || 0));
      const i = list.findIndex((j) => j.service_visits.id === curId); if (i < 0 || !list[i + 1]) return null;
      return await fetchReport(list[i + 1].service_visits.id);
    } catch (e) { return null; }
  }
  // WhatsApp-style comparison: each reading as  name   previous → this visit.
  function histCompareHtml(d, p, unitId) {
    if (!d.visit || !p || !p.visit) return "";
    const cj = (d.jobs || []).find((j) => j.equipment?.id === unitId), pj = (p.jobs || []).find((j) => j.equipment?.id === unitId);
    if (!cj || !pj) return "";
    const has = (c) => c.value != null && String(c.value).trim() !== "";
    const pmap = new Map((pj.checklist_lines || []).filter(has).map((c) => [c.key || c.label, c]));
    const num = (v) => { const m = /^(-?\d+(?:\.\d+)?)\s*[^\d\s.]{0,6}$/.exec(String(v).trim()); return m ? Number(m[1]) : null; };
    const rows = (cj.checklist_lines || []).filter(has).filter(rdKeep).sort((a, b) => keyNo(a) - keyNo(b)).map((c) => {
      const o = pmap.get(c.key || c.label); if (!o) return "";
      const a = num(o.value), b = num(c.value);
      const bad = a != null && b != null ? (a === 0 ? b !== 0 : Math.abs(b - a) / Math.abs(a) > 0.15) : String(o.value).trim().toLowerCase() !== String(c.value).trim().toLowerCase();
      return `<div class="wa-cmp-row"><div class="wa-cmp-n">${esc(c.label)}</div><div class="wa-cmp-o">${esc(o.value)}</div><div class="wa-cmp-ar">→</div><div class="wa-cmp-v ${bad ? "chg" : "same"}">${esc(c.value)}</div></div>`;
    }).filter(Boolean).join("");
    if (!rows) return "";
    return `<div class="wa-cmp"><div class="wa-cmp-hd">${esc(cj.equipment?.name || "Unit")} · ${esc(fmtDay(p.visit.visit_date))} against ${esc(fmtDay(d.visit.visit_date))}</div>${rows}<div class="wa-cmp-note">Orange means the reading or answer changed (numbers: more than 15%).</div></div>`;
  }
  function histReportHtml(d, unitId, prev) {
    const back = `<button class="back" data-hist-back>← Back to ${unitId ? "unit history" : "visits"}</button>`;
    if (d.offline) return back + `<div class="notice">Opening a past service report needs an internet connection.</div>`;
    if (d.error) return back + `<div class="notice">Could not load this report. ${esc(d.error.message || "")}</div>`;
    const v = d.visit;
    if (!v) return back + `<div class="notice">This report could not be found. It may have been removed.</div>`;
    const x = { photos: d.photos }, [cls, label] = histStatus(v);
    const jobs = [...d.jobs].sort((a, b) => (b.equipment?.id === unitId) - (a.equipment?.id === unitId));
    const blocks = jobs.map((j) => {
      const legacy = [j.work_done, j.tech_notes].filter(Boolean);
      const find = hasFindings(x, j) ? unitFindingsReadonly(x, j) : legacy.length ? `<div class="rv-unit-find">${legacy.map((t) => esc(t)).join("<br>")}</div>` : `<div class="rv-unit-find muted">No findings recorded for this unit.</div>`;
      return `<div class="rv-unit ${j.equipment?.id === unitId ? "rv-this" : ""}">
        <div class="rv-unit-name">${esc(j.equipment?.name || "Unit")}${j.equipment?.id === unitId ? ` <span class="rv-tag">This unit</span>` : ""}</div>
        <div class="rv-unit-sub">${esc(histServe(j.equipment || {}))} · ${esc(j.equipment?.sublocations?.name || "—")}</div>
        ${find}${histReadings(j)}</div>`;
    }).join("");
    const loose = (d.photos || []).filter((p) => !p.job_id);
    return `${back}<div class="jd-hd"><div class="jd-client">${esc(v.clients?.name || "Client")}</div>
      <div class="jd-ref">${esc(v.reference || "")}${v.sublocation ? " · " + esc(v.sublocation) : ""}</div>
      <div class="jd-time">${esc(fmtDay(v.visit_date))} · 🧑‍🔧 ${esc(v.technician_name || "Technician not recorded")}</div>
      <div class="jd-status-row"><span class="job-badge ${cls}">${esc(label)}</span><span class="jd-progress">${jobs.length} ${jobs.length === 1 ? "unit" : "units"} serviced</span></div>
      ${v.customer_concern ? `<div class="jd-concern"><b>Reported concern</b><br>${esc(v.customer_concern)}</div>` : ""}</div>
      ${histCompareHtml(d, prev, unitId)}
      ${st.user ? `<button type="button" class="btn teal jd-addeq" data-goadd="${esc(v.id)}">+ Add Equipment</button>` : ""}
      <div class="rv-units">${blocks || `<div class="notice">No units were recorded on this visit.</div>`}</div>
      ${loose.length ? `<div class="jd-concern"><b>Other photos from this visit</b><div class="ph-grid">${loose.map((p) => `<div class="ph"><img src="${esc(p.image)}" alt="Visit photo"></div>`).join("")}</div></div>` : ""}`;
  }
  async function renderHistReport() {
    const id = st.histReport.visit, unit = st.histReport.unit;
    const leave = async () => { st.histReport = null; await render(); if (unit) openUnitSheet(lastVisits, unit); };
    page.innerHTML = `<button class="back" data-hist-back>← Back to ${unit ? "unit history" : "visits"}</button>${skeletonHTML}`;
    page.querySelector("[data-hist-back]").onclick = leave;
    page.scrollTop = 0;
    let d; try { d = await fetchReport(id); } catch (e) { d = { error: e }; }
    if (!st.histReport || st.histReport.visit !== id || st.tab !== "history") return;
    page.innerHTML = histReportHtml(d, unit);
    wireGoAdd();
    page.querySelector("[data-hist-back]").onclick = leave;
    if (d && d.visit && unit) {
      const prev = await fetchPrevReport(unit, id);
      if (prev && st.histReport && st.histReport.visit === id && st.tab === "history") { const top = page.scrollTop; page.innerHTML = histReportHtml(d, unit, prev); wireGoAdd(); page.scrollTop = top; }
    }
    page.querySelector("[data-hist-back]").onclick = leave;
    page.scrollTop = 0;
  }

  // ---- Inspection form: what each reading is, how it is entered, and which part of the AC it belongs to ----
  const COND_OPTS = ["Normal", "Needs Cleaning", "Needs Repair", "Not Checked"];
  const LEAK_OPTS = ["No Leak", "Leak Found", "Not Checked"];
  const UNITS = { k09: "V", k10: "A", k11: "A", k12: "A", k13: "CFM", k22: "°C", k23: "°C", k24: "°C", k25: "°C", k26: "°C", k27: "%", k28: "%", k29: "°C", k30: "°C", k31: "Btu/lbm", k32: "Btu/lbm",
    k33: "CFM", k34: "BTU/h", k35: "CFM", k36: "BTU/h", k37: "°C", k39: "°C", k40: "psi", k41: "psi", k42: "°C", k43: "°C", k44: "°C", k45: "°C", k46: "°C", k47: "°C", k48: "°C", k49: "°C", k50: "psi", k51: "psi", k52: "psi", k56: "MΩ", k57: "MΩ", k58: "MΩ", k59: "CFM" };
  const keyNo = (c) => Number(String(c.key || "").replace(/\D/g, "")) || 0;
  const RD_HIDE = new Set([7, 8]);   // Wires & Terminals, Cable Ties/Paste/Grommets
  const rdKeep = (c) => !(/^k\d+$/.test(String(c && c.key || "")) && (keyNo(c) > 52 || RD_HIDE.has(keyNo(c))));   // the inspection list is exactly k01-k52; older extra rows (k53+) are never shown
  // Screen order: Drain Line / Blower Fan / Fan Motor sit before Wires, as on the mockup.
  const ordNo = (c) => { const n = keyNo(c); return n === 53 ? 15.1 : n === 54 ? 15.2 : n === 55 ? 15.3 : n; };
  function lineKind(c) {
    const n = keyNo(c), std = String(c.standard || "").trim();
    if (n === 21) return { kind: "notes" };
    if (n === 20) return { kind: "cond", opts: LEAK_OPTS };
    if (n === 38) return { kind: "text" };
    if (UNITS[c.key]) return { kind: "measure", unit: UNITS[c.key] };
    if (/^(normal|clean)$/i.test(std)) return { kind: "cond", opts: COND_OPTS };
    return { kind: "text" };
  }
  // ---- Reading sections: every reading belongs to one of these, whatever older names the data still carries ----
  const RD_STEPS = [
    { t: "Outdoor — Power ON", secs: ["PH 2 — Outdoor ON"] },
    { t: "Outdoor — Power OFF", secs: ["PH 1 — Outdoor OFF"] },
    { t: "Indoor Unit", secs: ["PH 3 — Indoor Unit"] },
    { t: "Line Set + Submit", secs: ["PH 4 — Line Set"] },
  ];
  const RD_SECTIONS = ["PH 1 — Outdoor OFF", "PH 2 — Outdoor ON", "PH 3 — Indoor Unit", "PH 4 — Line Set", "Fieldpiece — Air Side", "Fieldpiece — Refrigerant Side", "Fieldpiece — Manometer Pressure"];
  const RD_OUTDOOR = new Set(["PH 1 — Outdoor OFF", "PH 2 — Outdoor ON", "Fieldpiece — Refrigerant Side", "Fieldpiece — Manometer Pressure"]);
  const RD_OLD = { "outdoor off": 0, "outdoor on": 1, "indoor": 2, "lines": 3, "electrical": 1, "air": 4, "refrigerant": 5 };
  function rdSection(c) {
    const n = Number(String(c.key || "").replace(/\D/g, "")) || 0;
    if (/^k\d+$/.test(String(c.key || ""))) {
      if ((n >= 1 && n <= 8) || (n >= 56 && n <= 58)) return RD_SECTIONS[0];
      if ((n >= 9 && n <= 12) || n === 59) return RD_SECTIONS[1];
      if ((n >= 13 && n <= 16) || (n >= 53 && n <= 55)) return RD_SECTIONS[2];
      if (n >= 17 && n <= 21) return RD_SECTIONS[3];
      if (n >= 22 && n <= 37) return RD_SECTIONS[4];
      if (n >= 38 && n <= 49) return RD_SECTIONS[5];
      if (n >= 50 && n <= 52) return RD_SECTIONS[6];
    }
    return rdSectionName(c.section);
  }
  function rdSectionName(raw) {
    const t = String(raw || "").replace(/^ph\s*\d+\s*[—-]\s*/i, "").replace(/^fieldpiece\s*[—-]\s*/i, "").trim().toLowerCase();
    if (RD_OLD[t] != null) return RD_SECTIONS[RD_OLD[t]];
    if (/outdoor.*off/.test(t)) return RD_SECTIONS[0]; if (/outdoor.*(on|operat)/.test(t)) return RD_SECTIONS[1];
    if (/indoor/.test(t)) return RD_SECTIONS[2]; if (/line/.test(t)) return RD_SECTIONS[3];
    if (/air/.test(t)) return RD_SECTIONS[4]; if (/refrig/.test(t)) return RD_SECTIONS[5]; if (/manometer|pressure/.test(t)) return RD_SECTIONS[6];
    return raw || "Other";
  }
  // Does this reading make sense for this unit? Indoor-only units have no outdoor or refrigerant checks; heating readings are for heat pumps.
  function rdApplies(c, unit, section) {
    if (c.value != null && c.value !== "") return true;   // never hide something that was recorded
    if (unit.indoorOnly && RD_OUTDOOR.has(section)) return false;
    const n = Number(String(c.key || "").replace(/\D/g, "")) || 0;
    if ((n === 35 || n === 36) && !unit.heats) return false;
    return true;
  }
  const rdUnitInfo = (eq, lines) => {
    const name = String(eq?.name || "") + " " + String(eq?.equipment_categories?.name || eq?.category || "");
    const ls = lines || [];
    return { indoorOnly: /indoor only|fan ?coil|\bahu\b|air handl/i.test(name) || (ls.length > 0 && !ls.some((c) => c.phase === 1 || c.phase === 2)), heats: /heat ?pump|reverse|heating/i.test(name) };
  };
  const parseCond = (v, opts) => {
    if (v == null || v === "") return { opt: null, note: "" };
    const [h, ...r] = String(v).split(" — "), hit = opts.find((o) => o.toLowerCase() === h.trim().toLowerCase() || (o === "Normal" && /^clean$/i.test(h.trim())));
    return hit ? { opt: hit, note: r.join(" — ") } : { opt: null, note: String(v), legacy: true };
  };
  const numPart = (v, unit) => { const t = String(v ?? "").trim(); return unit && t.toLowerCase().endsWith(unit.toLowerCase()) ? t.slice(0, t.length - unit.length).trim() : t; };
  const isSample = (x) => Boolean(x.visit.is_demo) || /^(DSP-DEMO|CP-)/.test(String(x.visit.reference || ""));
  const isIndoorOnly = (j) => rdUnitInfo(j.equipment, j.checklist_lines).indoorOnly;

  function lineHtml(c, locked) {
    const k = lineKind(c), id = esc(c.id), flag = c._conflict ? `<small class="pend-tag bad">⚠ The website has a different value — open More › Sync to choose</small>` : c._pending ? `<small class="pend-tag">● not sent yet</small>` : "";
    const std = c.standard && c.standard !== "—" && k.kind !== "cond" ? `<small>Standard: ${esc(c.standard)}</small>` : "";
    const dis = locked ? " disabled" : "";
    if (k.kind === "cond") {
      const v0 = parseCond(c.value, k.opts), v = (!locked && !v0.opt && !v0.note && !c.value) ? { ...v0, opt: k.opts[0] } : v0, vc = VC[v.opt] || ["Select", "none"];
      return `<div class="rd" data-line="${id}" data-kind="cond"><div class="vc-row"><div class="vc-label">${esc(c.label)}</div><button type="button" class="vc-btn ${vc[1]}" data-vc${locked ? " disabled" : ""}>${vc[0]}</button></div>${flag}
        <div class="chips" role="radiogroup" aria-label="${esc(c.label)}" hidden>${k.opts.map((o) => `<button type="button" class="chip-o ${v.opt === o ? "on " + (o === "Normal" || o === "No Leak" ? "ok" : o === "Not Checked" ? "nc" : "bad") : ""}" role="radio" aria-checked="${v.opt === o}" data-opt="${esc(o)}"${dis}>${esc(o)}</button>`).join("")}</div>
        <input class="rd-note" data-note placeholder="${v.legacy ? "Earlier entry — choose a result" : "Describe issue…"}" value="${esc(v.note)}"${locked ? " readonly" : ""}${v.note || (v.opt && !["Normal", "No Leak", "Not Checked"].includes(v.opt)) ? "" : " hidden"}></div>`;
    }
    if (k.kind === "measure") {
      const stdT = c.standard && c.standard !== "—" ? esc(c.standard) : "";
      return `<div class="rd" data-line="${id}" data-kind="measure" data-unit="${esc(k.unit)}"><div class="rd-hd"><label for="m-${id}">${esc(c.label)}</label>${flag}</div>
        <div class="rd-num"><input id="m-${id}" data-num inputmode="decimal" autocomplete="off" value="${esc(numPart(c.value, k.unit))}" ${locked ? "readonly" : ""} placeholder="0.0"><span class="rd-unit">${esc(k.unit)}</span></div></div>`;
    }
    if (k.kind === "notes") {
      return `<div class="rd" data-line="${id}" data-kind="text">${flag}<textarea id="m-${id}" data-text rows="3" aria-label="${esc(c.label)}" ${locked ? "readonly" : ""} placeholder="Additional observations, findings, recommendations…">${esc(c.value ?? "")}</textarea></div>`;
    }
    return `<div class="rd" data-line="${id}" data-kind="text"><div class="rd-hd"><label for="m-${id}">${esc(c.label)}</label>${flag}</div>${std}<input id="m-${id}" data-text value="${esc(c.value ?? "")}" ${locked ? "readonly" : ""} placeholder="Enter value"></div>`;
  }
  // The value that goes on the line, from what is on screen. Empty means "not recorded yet".
  function lineValue(el) {
    const kind = el.dataset.kind;
    if (kind === "cond") {
      const on = el.querySelector(".chip-o.on"), note = el.querySelector("[data-note]").value.trim();
      return on ? (note ? on.dataset.opt + " — " + note : on.dataset.opt) : (note || null);
    }
    if (kind === "measure") { const t = el.querySelector("[data-num]").value.trim(); return t ? (Number.isFinite(Number(t.replace(",", "."))) ? t.replace(",", ".") + " " + el.dataset.unit : t) : null; }
    return el.querySelector("[data-text]").value.trim() || null;
  }
  // One Amp Draw per unit (like the mockup): the L2 / L3 lines are not shown on the reading screen (saved values stay in the database).
  // Manual inspection = PH 1-4 only. Air Side, Refrigerant Side and Manometer come from the PDF report; their lines stay in the database and in every readings view.
  const MANUAL_KEYS = new Set(["k01", "k02", "k03", "k04", "k05", "k06", "k07", "k08", "k09", "k10", "k11", "k12", "k13", "k14", "k15", "k16", "k17", "k18", "k19", "k20", "k21"]);
  const PDF_KEYS = new Set(Array.from({ length: 31 }, (_, i) => "k" + (22 + i)));   // k22-k52
  // Before / After Service: each unit has two sets of the same inspection lines. st.rdStage says which one is on screen.
  st.rdStage = st.rdStage || "before";
  const hasStages = (j) => (j.after_lines || []).length > 0;
  const stageLines = (j) => (st.rdStage === "after" && hasStages(j) ? j.after_lines : j.checklist_lines) || [];
  const stagedJob = (j) => ({ ...j, checklist_lines: stageLines(j) });
  function stageStatus(j, stage) {
    const jj = { ...j, checklist_lines: (stage === "after" ? j.after_lines : j.checklist_lines) || [] };
    const tot = shownLines(jj).length, n = checkedCount(jj);
    const a = typeof n === "object" && n ? n.done : n, t = typeof n === "object" && n && n.total != null ? n.total : tot;
    return { done: a || 0, total: t || 0, state: !a ? "none" : a >= t && t ? "done" : "part" };
  }
  const shownLines = (j) => { const u = rdUnitInfo(j.equipment, j.checklist_lines); return (j.checklist_lines || []).filter((c) => MANUAL_KEYS.has(c.key) && rdKeep(c) && rdApplies(c, u, rdSection(c))); };
  function checkedCount(j) {
    const need = shownLines(j).filter((c) => lineKind(c).kind !== "notes");
    return { done: need.filter((c) => { const k = lineKind(c), v = k.kind === "cond" ? parseCond(c.value, k.opts).opt : c.value; return v != null && v !== "" && !/^not checked/i.test(v); }).length, total: need.length };
  }

  // MeasureQuick report PDF, right in the Line Set & Submit tab (it is stored with the unit's photos, same as before).
  function mqBlock(x, j, locked) {
    return `<div class="mq-box"><div class="mq-t">PDF Measurement Report${(j.after_lines || []).length ? " — " + (pdfStageOf(j) === "after" ? "After" : "Before") + " Service" : ""}</div>${pdfBox(x, j, locked)}</div>`;
  }
  // Mockup zones: which heading each reading sits under on its step.
  function rdZone(c, gname) {
    const n = keyNo(c);
    if (n >= 1 && n <= 8) return "Visual / Tactile"; if (n >= 56 && n <= 58) return "Megger Test — Insulation Resistance (pass ≥ 1.0 MΩ)";
    if (n === 9) return "Line Voltage"; if (n >= 10 && n <= 12) return "Amp Draw"; if (n === 59) return "Outdoor Airflow";
    if (n === 13) return "Indoor — Power ON"; if ((n >= 14 && n <= 16) || (n >= 53 && n <= 55)) return "Indoor — Power OFF";
    if (n >= 17 && n <= 19) return "Visual"; if (n === 20) return "Leak Check"; if (n === 21) return "Technician Notes";
    return gname;
  }
  const VC = { "Normal": ["✓ Normal", ""], "Needs Cleaning": ["⚡ Alert", "alert"], "Needs Repair": ["⚠ Flagged", "flagged"], "Not Checked": ["– Not Checked", "nc"], "No Leak": ["✓ No Leak", ""], "Leak Found": ["⚠ Flagged", "flagged"] };
  function unitForm(x, j0) {
    const j = stagedJob(j0), locked = isLocked(x.visit), eq = j.equipment || {}, indoorOnly = isIndoorOnly(j);
    const stg = hasStages(j0) ? st.rdStage : "before", ss = hasStages(j0) ? stageStatus(j0, stg) : null;
    const SL = { none: ["Not Started", "ns"], part: ["In Progress", "ip"], done: ["Completed", "dn"] };
    const tabs = hasStages(j0) ? `<div class="bf-tabs" role="tablist" aria-label="Service stage"><button type="button" role="tab" class="bf-tab ${stg === "before" ? "on" : ""}" data-stage="before" aria-selected="${stg === "before"}">Before Service</button><button type="button" role="tab" class="bf-tab ${stg === "after" ? "on" : ""}" data-stage="after" aria-selected="${stg === "after"}">After Service</button></div>
      <div class="bf-bar"><span class="bf-name">${stg === "after" ? "After" : "Before"} Readings</span><span class="bf-pill ${SL[ss.state][1]}">${SL[ss.state][0]}</span></div>` : "";
    const groups = [];
    shownLines(j).slice().sort((a, b) => (a.phase ?? 0) - (b.phase ?? 0) || ordNo(a) - ordNo(b)).forEach((c) => {
      const name = rdSection(c); let g = groups.find((y) => y.name === name); if (!g) { g = { name, rows: [] }; groups.push(g); } g.rows.push(c);
    });
    groups.sort((a, b) => { const ia = RD_SECTIONS.indexOf(a.name), ib = RD_SECTIONS.indexOf(b.name); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    const prog = checkedCount(j), model = eq.model ? esc(eq.model) : "—", serial = String(eq.serial_number || "").replace(/^…/, "");
    const body = (g) => g.rows.map((c) => lineHtml(c, locked)).join("");
    // Numbered steps (1-4), like the old Field Entry mockup: each step shows its own section(s) only.
    const steps = RD_STEPS.map((d) => ({ t: d.t, gs: groups.filter((g) => d.secs.includes(g.name)) }));
    groups.filter((g) => !RD_STEPS.some((d) => d.secs.includes(g.name))).forEach((g) => steps[steps.length - 1].gs.push(g));
    const live = steps.filter((p) => p.gs.length);
    const cur = Math.min(Math.max(st.rdStep || 0, 0), Math.max(live.length - 1, 0));
    const CIRC = ["①", "②", "③", "④", "⑤", "⑥", "⑦"];
    const gHtml = (g) => {
      const chunks = []; g.rows.forEach((c) => { const z = rdZone(c, g.name), l = chunks[chunks.length - 1]; if (l && l.z === z) l.rows.push(c); else chunks.push({ z, rows: [c] }); });
      const isLine = g.name === "PH 4 — Line Set", mq = () => `<div class="ph-zone">Attach Measurement Report PDF</div><div class="rd-card">${mqBlock(x, j, locked)}</div>`;
      let did = false;
      const out = chunks.map((ch) => { return (ch.z === g.name ? "" : `<div class="ph-zone">${esc(ch.z)}</div>`) + `<div class="rd-card">${ch.rows.map((c) => lineHtml(c, locked)).join("")}</div>`; });
      if (isLine && !did) out.push(mq());
      return out.join("");
    };
    const SV = (d) => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const OUT = SV('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="4"/><path d="M12 8v8M8 12h8"/>'), INN = SV('<rect x="3" y="5" width="18" height="8" rx="2"/><path d="M6 17l1 3M12 17v3M18 17l-1 3"/>'), LIN = SV('<path d="M4 8h10a4 4 0 010 8H8a3 3 0 000 6"/>');
    const ICONS = [OUT, OUT, INN, LIN, OUT, OUT, OUT];
    const main = live.map((p, i) => `<div class="rd-pane" role="group" data-step="${i}" ${i === cur ? "" : "hidden"}><div class="ph-title"><span class="ph-ic">${ICONS[i] || "•"}</span>${esc(p.t)}</div>${p.gs.map((g) => gHtml(g)).join("")}</div>`).join("");
    return `<div class="mk"><div class="mk-clock" id="mk-clock">—</div>
      <div class="mk-hd"><div class="mk-row"><button class="mk-back" data-back-unit>‹ Back to Visit Summary</button><span class="msg mk-st" id="msg" role="status" aria-live="polite"></span></div>
        <button type="button" class="mk-dev" data-unit-hist="${esc(eq.id || j.equipment_id || "")}"><span class="mk-id"><span class="mk-name">${esc(eq.name || "AC unit")}</span><span class="mk-meta">${esc([serial ? "···" + serial : "", eq.sublocations?.name].filter(Boolean).join(" · "))}</span></span><span class="mk-hint">History ↗</span></button></div>
      ${tabs}
      ${locked ? `<div class="notice" style="margin:8px 12px">This visit is ${esc(STAGES[stageOf(x.visit)][1].toLowerCase())}, so it can't be edited.</div>` : ""}
      ${(j0.checklist_lines || []).length ? "" : `<div class="notice" style="margin:8px 12px">This unit has no inspection form yet. Tap <b>Sync</b> while online.</div>`}
      ${main}</div>` + unitFindingsCard(x, j0);
  }

  // ---------- loading feedback ----------
  const skeletonHTML = `<div class="skeleton"><div class="skel w40"></div><div class="skel h48"></div><div class="skel"></div><div class="skel w60"></div></div>`;
  // ---------- launch splash (shared design-system component .boot) ----------
  const SPLASH_MIN = 1800;   // ms the splash stays at least; if the app is not ready by then, the bar keeps moving until it is
  let splashT0 = 0;          // initial launch counts from page start
  function showSplash() {
    const old = document.getElementById("boot-splash"); if (old) old.remove();
    const s = document.createElement("div"); s.id = "boot-splash"; s.className = "boot"; s.setAttribute("role", "status"); s.setAttribute("aria-label", "Starting AirLogic");
    s.innerHTML = '<div class="boot-stage"><i class="boot-ripple"></i><i class="boot-ripple r2"></i><img class="bl bl-arc" src="logo-arc.png" alt=""><img class="bl bl-needle" src="logo-needle.png" alt=""><img class="bl bl-word" src="logo-word.png" alt=""></div><div class="boot-name"><span>v1.2</span></div><div class="boot-bar"><i></i></div>';
    (document.querySelector(".app") || document.body).appendChild(s); splashT0 = performance.now();
  }
  function hideSplash() {
    const s = document.getElementById("boot-splash");
    if (!s || s.classList.contains("gone") || s.dataset.leaving) return;
    s.dataset.leaving = "1";
    setTimeout(() => { s.classList.add("gone"); setTimeout(() => s.remove(), 300); }, Math.max(0, SPLASH_MIN - (performance.now() - splashT0)));
  }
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
  // Minimum visible time per action (visual only: the work itself is never delayed or faked). A slower action just keeps its spinner until it finishes.
  const BUSY_MIN = [[/^(adding|creating)/i, 800], [/^(saving|updating)/i, 900], [/^assigning/i, 1000], [/^(closing|submitting)/i, 1100], [/^(approving|rejecting|returning|sending|cancelling)/i, 1000], [/^deleting/i, 900], [/^uploading pdf/i, 1000], [/^(uploading|attaching)/i, 800]];
  const BUSY_HOLD = 500;   // the check stays this long before the form closes or the page moves on
  var busyBad = 0;         // time of the last error message shown, so a failure the code already reported never gets a check
  const busyMin = (label) => { const m = BUSY_MIN.find((r) => r[0].test(String(label || ""))); return m ? m[1] : 0; };
  const busyWait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function withBusy(el, label, fn) {
    const done = busy(el, label), t0 = Date.now(), min = busyMin(label), connected = Boolean(el && el.isConnected);
    let res, threw = false;
    try { res = await fn(); } catch (e) { threw = true; throw e; } finally {
      const failed = threw || (res && (res.ok === false || res.error)) || busyBad >= t0;
      if (!failed && min && connected) { const left = min - (Date.now() - t0); if (left > 0) await busyWait(left); }
      done();
      if (el && el.isConnected) {
        if (failed) { el.classList.remove("is-invalid"); void el.offsetWidth; el.classList.add("is-invalid"); setTimeout(() => el.classList.remove("is-invalid"), 400); }
        else if (min || (res && res.ok === true)) {
          el.classList.add("is-ok");
          if (min && connected) await busyWait(BUSY_HOLD);
          if (el.isConnected) el.classList.remove("is-ok");
        }
      }
    }
    return res;
  }

  // ---------- actions ----------
  const norm = (v) => (v === undefined || v === "" ? null : v);
  const splitLines = (t) => String(t || "").split("\n").map((l) => l.trim()).filter(Boolean);

  // ---- Findings & work for one AC unit: its own Save button, saved under that unit ----
  function readFindings() {
    const f = {};
    document.querySelectorAll("[data-fd]").forEach((el) => { f[el.dataset.fd] = el.dataset.fd === "diagnosis" ? el.value : splitLines(el.value); });
    return f;
  }
  // Saved -> Syncing -> Synced. "Synced" only once the server has confirmed it and nothing is left waiting.
  function fdState() {
    const el = document.getElementById("fd-state"); if (!el || st.formJob == null) return;
    let cls = "", text = "";
    const s = air.jobSaveState(st.formJob);
    if (st.fdDirty) { cls = "dirty"; text = "Not saved yet"; }
    else if (s === "held") { cls = "bad"; text = "⚠ Needs your decision — open More › Sync"; }
    else if (s === "syncing") { cls = "wait"; text = "Syncing…"; }
    else if (s === "saved") { cls = "wait"; text = navigator.onLine ? "Saved on this phone · sending soon" : "Saved on this phone · will sync when you're online"; }
    else if (st.fdSaved) { cls = "ok"; text = "✓ Synced with the website"; }
    el.className = "fd-state " + cls; el.textContent = text;
  }
  async function saveUnitFindings() {
    const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob);
    if (!j) { toast("This unit is no longer on this phone. Go back and sync."); return false; }
    if (isLocked(x.visit)) { toast("This visit is locked, so it can't be edited."); return false; }
    try { await air.saveJobFindings(x.visit.id, j.id, readFindings()); await air.startVisit(x.visit.id); }
    catch (e) { toast(e.message || "Could not save."); return false; }
    st.fdDirty = false; st.fdSaved = true; fdState();
    if (navigator.onLine) {
      let s = await air.sync("save");
      if (s.pending && s.code !== "failed") s = await air.sync("save");   // an edit made while a sync was running
    }
    fdState();
    return true;
  }
  // Leaving a unit with typed-but-unsaved findings: offer to save so nothing is lost.
  async function leaveUnit() {
    if (st.fdDirty && confirm("You have findings for this unit that are not saved yet.\n\nOK = save them and leave.\nCancel = stay and keep editing.")) { if (!(await saveUnitFindings())) return; }
    else if (st.fdDirty) return;
    st.formJob = null; st.formVisit = null; st.fdDirty = false; st.fdSaved = false;
    render();
  }
  // Tapping a result selects it; tapping it again clears it. Nothing is chosen for the technician.
  // Numbered steps: ← Prev, dots 1..n, Save & Next → (the last step says Submit).
  function wireSteps(locked) {
    const panes = [...page.querySelectorAll(".rd-pane")]; if (!panes.length) return;
    const n = panes.length, mainEl = () => document.querySelector("main");
    const label = () => { const nx = saveBar.querySelector("#save"), c = st.rdStep || 0; if (nx && !nx.dataset.busy) nx.textContent = c === n - 1 ? (locked ? "Close" : "Submit") : "Next →"; };
    const paint = () => {
      const c = Math.min(Math.max(st.rdStep || 0, 0), n - 1); st.rdStep = c;
      panes.forEach((p, i) => { p.hidden = i !== c; });
      saveBar.querySelectorAll(".ph-dot").forEach((d, i) => d.classList.toggle("on", i === c));
      const pv = saveBar.querySelector("[data-prev]"); if (pv) pv.disabled = c === 0;
      label();
      const m = mainEl(); if (m) m.scrollTo({ top: 0, behavior: "auto" });
    };
    const dots = Array.from({ length: n }, (_, i) => `<button type="button" class="ph-dot" data-ph="${i}" aria-label="Step ${i + 1}">${i + 1}</button>`).join("");
    saveBar.innerHTML = `<button class="btn" data-prev>← Prev</button><div class="ph-dots">${dots}</div><button class="btn teal" id="save"></button>`;
    saveBar.classList.add("steps"); saveBar.style.bottom = (nav.hidden ? 0 : nav.offsetHeight) + "px";
    const goto = async (i) => { if (!locked) await saveUnit(); st.rdStep = i; };
    saveBar.querySelector("[data-prev]").onclick = () => { st.rdStep = Math.max(0, (st.rdStep || 0) - 1); paint(); };
    saveBar.querySelectorAll(".ph-dot").forEach((d) => d.onclick = async () => { await withBusy(d, "…", () => goto(Number(d.dataset.ph))); paint(); });
    const nx = saveBar.querySelector("#save");
    nx.onclick = async () => {
      const c = st.rdStep || 0;
      await withBusy(nx, locked ? "…" : (c >= n - 1 ? "Submitting…" : "Saving…"), async () => { if (!locked) await saveUnit(); });
      if (c >= n - 1) { await leaveUnit(); return; }
      st.rdStep = c + 1; paint();
    };
    paint();
  }
  // Tap a check's pill: Mark Issue pop-up (Alert / Flagged + optional note), like the mockup.
  function markIssue(el) {
    const chips = [...el.querySelectorAll(".chip-o")], opts = chips.map((b) => b.dataset.opt), cur = (chips.find((b) => b.classList.contains("on")) || {}).dataset?.opt;
    const alertO = opts.includes("Needs Cleaning") ? "Needs Cleaning" : null, flagO = opts.includes("Needs Repair") ? "Needs Repair" : opts.includes("Leak Found") ? "Leak Found" : null, okO = opts[0];
    const note = el.querySelector("[data-note]"), label = el.querySelector(".vc-label").textContent;
    const back = document.createElement("div"); back.className = "mi-back";
    back.innerHTML = `<div class="mi-sheet" role="dialog" aria-modal="true"><div class="mi-k">Mark issue</div><div class="mi-t">${esc(label)}</div><textarea class="mi-note" rows="3" placeholder="Add note (optional)…">${esc(note ? note.value : "")}</textarea>
      <div class="mi-btns">${alertO ? `<button type="button" class="mi-alert" data-mi="${esc(alertO)}">⚡ Alert</button>` : ""}${flagO ? `<button type="button" class="mi-flag" data-mi="${esc(flagO)}">⚠ Flagged</button>` : ""}</div>
      ${cur && cur !== okO ? `<button type="button" class="mi-ok" data-mi="${esc(okO)}">✓ Back to ${esc(okO)}</button>` : ""}<button type="button" class="mi-cancel">Cancel</button></div>`;
    document.body.appendChild(back);
    const close = () => { back.style.transition = "opacity var(--ds-dur-fast) var(--ds-ease)"; back.style.opacity = "0"; setTimeout(() => back.remove(), 150); }, ta = back.querySelector(".mi-note");
    back.onclick = (e) => { if (e.target === back) close(); };
    back.querySelector(".mi-cancel").onclick = close;
    back.querySelectorAll("[data-mi]").forEach((b) => b.onclick = () => {
      const opt = b.dataset.mi, chip = chips.find((c) => c.dataset.opt === opt), txt = opt === okO ? "" : ta.value.trim();
      if (chip && !chip.classList.contains("on")) chip.click();
      if (note) { note.value = txt; note.hidden = !txt; note.dispatchEvent(new Event("input", { bubbles: true })); if (document.activeElement === note) note.blur(); }
      close();
    });
    ta.focus();
  }
  function wireReadings(locked) {
    wireSteps(locked);
    // Before / After tabs: what was typed is saved first, then the other set opens on the same page. Nothing is copied between them.
    page.querySelectorAll("[data-stage]").forEach((b) => b.onclick = async () => {
      if (b.dataset.stage === st.rdStage) return;
      if (!locked) { try { await saveUnit(); } catch (e) {} }
      st.rdStage = b.dataset.stage; pdfUndo(); st.fdDirty = false; render();
    });
    const clk = document.getElementById("mk-clock");
    if (clk) {
      const tick = () => { const el = document.getElementById("mk-clock"); if (!el) { clearInterval(st.clockT); return; } const d = new Date(); el.textContent = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + " · " + d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); };
      clearInterval(st.clockT); tick(); st.clockT = setInterval(tick, 1000);
    }
    const hb = page.querySelector("[data-unit-hist]"); if (hb) hb.onclick = () => { if (hb.dataset.unitHist) openUnitSheet(lastVisits, hb.dataset.unitHist); };
    if (locked) return;
    const upd = () => {
      let done = 0, total = 0;
      page.querySelectorAll(".rd-card .rd").forEach((el) => { if (el.closest(".rd-adv")) return; if (el.dataset.kind === "text" && el.querySelector("textarea")) return; total++; const on = el.dataset.kind === "cond" ? el.querySelector(".chip-o.on") : null, v = el.dataset.kind === "cond" ? (on ? on.dataset.opt : null) : lineValue(el); if (v && !/^not checked/i.test(v)) done++; });
      const p = document.getElementById("rd-prog"); if (p) p.firstChild.nodeValue = done + " of " + total + " readings complete"; const bar = document.getElementById("rd-bar"); if (bar) bar.style.width = (total ? Math.round(100 * done / total) : 0) + "%";
      page.querySelectorAll(".rd-pane").forEach((pn) => { let d = 0, t = 0; pn.querySelectorAll(".rd").forEach((el) => { if (el.querySelector("textarea")) return; t++; const on = el.dataset.kind === "cond" ? el.querySelector(".chip-o.on") : null, v = el.dataset.kind === "cond" ? (on ? on.dataset.opt : null) : lineValue(el); if (v && !/^not checked/i.test(v)) d++; }); const dot = saveBar.querySelector('.ph-dot[data-ph="' + pn.dataset.step + '"]'); if (dot) dot.classList.toggle("done", t > 0 && d === t); });
    };
    page.querySelectorAll(".rd").forEach((el) => {
      el.querySelectorAll(".chip-o").forEach((b) => b.onclick = () => {
        const was = b.classList.contains("on");
        el.querySelectorAll(".chip-o").forEach((o) => { o.classList.remove("on", "ok", "bad", "nc"); o.setAttribute("aria-checked", "false"); });
        if (!was) { b.classList.add("on", b.dataset.opt === "Normal" || b.dataset.opt === "No Leak" ? "ok" : b.dataset.opt === "Not Checked" ? "nc" : "bad"); b.setAttribute("aria-checked", "true"); }
        const pill = el.querySelector("[data-vc]"); if (pill) { const o = el.querySelector(".chip-o.on"), vc = o ? VC[o.dataset.opt] || [o.dataset.opt, "flagged"] : ["Select", "none"]; pill.className = "vc-btn " + vc[1]; pill.textContent = vc[0]; }
        const note = el.querySelector("[data-note]"); if (note) { note.hidden = (was || ["Normal", "No Leak", "Not Checked"].includes(b.dataset.opt)) && !note.value; if (!was && !["Normal", "No Leak", "Not Checked"].includes(b.dataset.opt)) note.focus(); }
        upd();
      });
      const vb = el.querySelector("[data-vc]");
      if (vb) vb.onclick = () => markIssue(el);
      el.querySelectorAll("input,textarea").forEach((i) => i.addEventListener("input", upd));
    });
  }
  // ---------- PDF report: read the measurements and fill the empty readings ----------
  const pdfUi = { job: null, set: null, res: null, name: "", filled: [], conflicts: [], unplaced: [], notes: false, busy: false, msg: "", plan: null };
  function refreshPdfLists(x, j) { const locked = isLocked(x.visit); document.querySelectorAll("[data-pdf-list]").forEach((el) => { el.innerHTML = pdfRows(x, j, locked); }); }
  const pdfSlots = () => [...document.querySelectorAll(".pdf-res-slot")];
  const pdfField = (j, key) => { const c = stageLines(j).find((q) => q.key === key); return c ? page.querySelector(`[data-line="${c.id}"]`) : null; };
  const pdfLine = (j, key) => stageLines(j).find((q) => q.key === key);
  // PDF readings have no typing boxes. They wait here (pdfUi.filled) and are written with the checklist when it is saved.
  const pdfBare = (v, k) => { const u = UNITS[k]; return u && v.endsWith(" " + u) ? v.slice(0, -u.length - 1).trim() : v; };
  const pdfStored = (f) => { const u = UNITS[f.key], n = Number(String(f.value).replace(",", ".")); return u && Number.isFinite(n) ? String(f.value).replace(",", ".") + " " + u : String(f.value); };
  function pdfUndo() { pdfUi.filled = []; pdfUi.conflicts = []; pdfUi.unplaced = []; }
  function pdfApply(j, set) {
    pdfUndo(); pdfUi.done = false;
    const plan = AirPdf.plan(set, { unit: (k) => UNITS[k], current: (k) => { const c = pdfLine(j, k); return c && c.value != null ? pdfBare(String(c.value).trim(), k) : ""; } });
    plan.fill.forEach((f) => { if (!pdfLine(j, f.key)) pdfUi.unplaced.push(f); else pdfUi.filled.push(f); });
    plan.conflict.forEach((f) => { if (!pdfLine(j, f.key)) pdfUi.unplaced.push(f); else pdfUi.conflicts.push(f); });
    pdfUi.plan = plan;
  }
  const pdfMeasured = (set) => [set.measured.date, set.measured.time].filter(Boolean).join(" ");
  const pdfFirstSentence = (t) => { const m = /^(.+?[.!?])(\s|$)/.exec(String(t || "")); return m ? m[1] : String(t || ""); };
  function pdfPanel() {
    const r = pdfUi.res, set = pdfUi.set; if (!r) return "";
    if (pdfUi.msg) return `<div class="pdf-res"><div class="pdf-res-hd"><b>${esc(pdfUi.name)}</b></div><div class="pdf-res-msg ${pdfUi.msgCls || ""}">${esc(pdfUi.msg)}</div></div>`;
    const plan = pdfUi.plan, nF = pdfUi.filled.length, nC = pdfUi.conflicts.length, nR = (plan.review || []).length + pdfUi.unplaced.length, nS = plan.skipped.length + 0;
    const li = (a) => a.map((t) => `<li>${t}</li>`).join("");
    const opts = r.sets.length > 1 ? `<label class="pdf-set">Measurement set <select data-pdfres-set>${r.sets.map((q) => `<option value="${q.n}"${q.n === set.n ? " selected" : ""}>Set ${q.n}${pdfMeasured(q) ? " · " + esc(pdfMeasured(q)) : ""}</option>`).join("")}</select></label>` : "";
    const diag = r.diagnostics.length ? r.diagnostics.map((d) => (d.title ? esc(d.title) + ": " : "") + esc(pdfFirstSentence(d.text))).join(" ") : "";
    const hasExtra = r.notes || diag || (r.fromNotes || []).length || (set.extra || []).length;
    return `<div class="pdf-res" role="status">
      <div class="pdf-res-hd"><b>${esc(pdfUi.name)}</b><span>${esc(pdfMeasured(set))}</span></div>${opts}
      <div class="pdf-sum"><span class="ok"><b>${nF}</b> ${pdfUi.done ? "saved" : "ready to save"}</span><span class="${nC ? "bad" : ""}"><b>${nC}</b> to review</span><span><b>${nS + nR}</b> not filled</span></div>
      ${nF && !pdfUi.done ? `<div class="pdf-hint">These readings are saved with the checklist when you tap Next or Submit. Nothing to type.</div>` : `<div class="pdf-hint">${nF ? "Saved with the checklist." : "No new reading was needed from this report."}</div>`}
      ${nC ? `<details class="pdf-sec bad"${nC <= 3 ? " open" : ""}><summary><b>${nC} different from the saved reading</b></summary><ul>${pdfUi.conflicts.map((c) => `<li><span>${esc(c.label)}: saved <b>${esc(c.mine)}</b>, PDF <b>${esc(c.pdf)}</b></span><span class="pdf-cb"><button type="button" class="pdf-b" data-pdfres-use="${esc(c.key)}">Use PDF</button><button type="button" class="pdf-b" data-pdfres-keep="${esc(c.key)}">Keep mine</button></span></li>`).join("")}</ul>${nC > 1 ? `<button type="button" class="pdf-b" data-pdfres-keepall>Keep all mine</button>` : ""}</details>` : ""}
      ${nR ? `<div class="pdf-sec"><b>Not filled, needs a look</b><ul>${li([...(plan.review || []).map((c) => esc(c.label) + ": " + esc(c.pdf) + " — " + esc(c.why)), ...pdfUi.unplaced.map((c) => esc(c.label) + ": " + esc(c.show) + " — this unit's form has no such reading")])}</ul></div>` : ""}
      ${nF ? `<div class="pdf-act"><button type="button" class="pdf-b" data-pdfres-undo>Clear PDF values</button></div>` : ""}
      <details class="pdf-more"><summary>Not in the report (${nS})</summary><ul>${li(plan.skipped.map((c) => esc(c.label) + " — " + esc(c.why)))}</ul></details>
      ${hasExtra ? `<details class="pdf-more"><summary>Notes and findings in the report</summary>
        ${r.notes ? `<p><b>Technician notes</b><br>${esc(r.notes)}</p>` : ""}${diag ? `<p><b>Diagnostic</b><br>${diag}</p>` : ""}
        ${(r.fromNotes || []).length ? `<p><b>Readings written in the notes (not filled in, the report does not say where they belong)</b><br>${r.fromNotes.map((q) => esc(q.label) + " " + esc(q.value)).join(" · ")}</p>` : ""}
        ${(set.extra || []).length ? `<p><b>Other values in the report (no reading on the form)</b><br>${set.extra.map((q) => esc(q.label) + " " + esc(q.value)).join(" · ")}</p>` : ""}
        ${(r.notes || diag) && !isLockedNow() ? `<button type="button" class="pdf-b" data-pdfres-notes ${pdfUi.notes ? "disabled" : ""}>${pdfUi.notes ? "Added to Technician Notes ✓" : "Add to Technician Notes"}</button>` : ""}</details>` : ""}
    </div>`;
  }
  const isLockedNow = () => { const x = lastVisits && lastVisits.find((v) => v.visit.id === st.formVisit); return !x || isLocked(x.visit); };
  const pdfPaint = () => { const h = pdfPanel(); pdfSlots().forEach((s) => { s.innerHTML = h; }); };
  async function pdfRead(source, name) {
    const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob);
    if (!j || pdfUi.busy) return;
    Object.assign(pdfUi, { job: st.formJob, busy: true, set: null, res: { sets: [], diagnostics: [], notes: "" }, name: name || "PDF report", notes: false, msg: "Extracting readings…", msgCls: "wait", filled: [], conflicts: [], unplaced: [] });
    pdfPaint();
    let r;
    try {
      const buf = source instanceof ArrayBuffer ? source : await pdfBlob(source).arrayBuffer();
      r = await AirPdf.read(buf);
    } catch (e) {
      Object.assign(pdfUi, { busy: false, msg: "Could not read this PDF on this phone. It is attached. Type the readings in, or tap Read to try again.", msgCls: "bad" }); pdfPaint(); return;
    }
    pdfUi.busy = false; pdfUi.res = r;
    const withVals = r.sets.filter((q) => Object.keys(q.values).length);
    if (!r.hasText) { pdfUi.msg = "This PDF is a picture or scan, so the readings cannot be read automatically. It is attached."; pdfUi.msgCls = "bad"; pdfPaint(); return; }
    if (!withVals.length) { pdfUi.msg = "No Job Link measurement table was found in this PDF, so nothing was filled in. It is attached."; pdfUi.msgCls = "bad"; pdfPaint(); return; }
    pdfUi.msg = ""; pdfUi.set = withVals.slice().sort((a, b) => Object.keys(b.values).length - Object.keys(a.values).length || b.n - a.n)[0];
    pdfApply(j, pdfUi.set); pdfPaint();
    const n = pdfUi.filled.length, c = pdfUi.conflicts.length;
    toast(n ? `Readings extracted (${n}). They save with the checklist.` + (c ? ` ${c} differ from yours.` : "") : c ? `${c} reading${c === 1 ? "" : "s"} in the PDF differ from yours. Review them.` : "Nothing new to fill in from this PDF.");
  }
  let pdfWired = false;
  function wirePdfActions() {
    if (pdfWired) return; pdfWired = true;
    const cur = async () => { const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob); return { x, j }; };
    document.addEventListener("click", async (e) => {
      const v = e.target.closest("[data-pdf-view]"), rd = e.target.closest("[data-pdf-read]");
      if (v || rd) {
        const id = (v || rd).closest("[data-pdf-id]")?.dataset.pdfId, all = (await air.view()).flatMap((q) => q.photos || []), ph = all.find((p) => p.id === id);
        if (!ph) return;
        if (v) { const url = URL.createObjectURL(pdfBlob(ph.image)), w = window.open(url, "_blank"); if (!w) { const a = document.createElement("a"); a.href = url; a.download = pdfFileName(ph.image); document.body.appendChild(a); a.click(); a.remove(); } setTimeout(() => URL.revokeObjectURL(url), 60000); }
        else await withBusy(rd, "Extracting readings…", async () => { await pdfRead(await pdfBlob(ph.image).arrayBuffer(), pdfFileName(ph.image)); });
        return;
      }
      const use = e.target.closest("[data-pdfres-use]"), keep = e.target.closest("[data-pdfres-keep]"), undo = e.target.closest("[data-pdfres-undo]"), nb = e.target.closest("[data-pdfres-notes]"), keepAll = e.target.closest("[data-pdfres-keepall]");
      if (!use && !keep && !undo && !nb && !keepAll) return;
      const { j } = await cur(); if (!j) return;
      if (use || keep) {
        const key = (use || keep).dataset.pdfresUse || (use || keep).dataset.pdfresKeep, c = pdfUi.conflicts.find((q) => q.key === key);
        if (c) { if (use) pdfUi.filled.push(c); pdfUi.conflicts = pdfUi.conflicts.filter((q) => q.key !== key); pdfPaint(); }
      } else if (keepAll) { pdfUi.conflicts = []; pdfPaint(); toast("Kept everything you typed."); }
      else if (undo) { pdfUndo(); pdfUi.plan = { fill: [], skipped: pdfUi.plan ? pdfUi.plan.skipped : [], review: [] }; pdfPaint(); toast("PDF values cleared. Nothing you typed was touched."); }
      else if (nb) {
        const el = pdfField(j, "k21"), r = pdfUi.res, set = pdfUi.set, ta = el && el.querySelector("textarea"); if (!ta) { toast("This unit has no Technician Notes box."); return; }
        const tag = "Job Link " + pdfMeasured(set), diag = r.diagnostics.map((d) => (d.title ? d.title + ": " : "") + pdfFirstSentence(d.text)).join(" ");
        if (ta.value.includes(tag)) { toast("Already added."); return; }
        const line = tag + (r.notes ? " — Notes: " + r.notes : "") + (diag ? " — Diagnostic: " + diag : "");
        ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + line; ta.dispatchEvent(new Event("input", { bubbles: true })); pdfUi.notes = true; pdfPaint(); toast("Added to Technician Notes. Save to keep it.");
      }
    });
    document.addEventListener("change", async (e) => {
      const sel = e.target.closest("[data-pdfres-set]"); if (!sel) return;
      const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob), set = pdfUi.res && pdfUi.res.sets.find((q) => q.n === Number(sel.value));
      if (j && set) { pdfUi.set = set; pdfApply(j, set); pdfPaint(); }
    });
  }

  function wireUnitFindings() {
    const panel = document.getElementById("fd-panel"), openBtn = document.getElementById("fd-open");
    if (panel && openBtn) {
      // The page sits in a scroll container that would trap a full-screen layer, so the panel is moved to the app frame while open.
      document.querySelectorAll(".app > .fd-panel").forEach((o) => { if (o !== panel) o.remove(); });
      const close = () => { panel.hidden = true; page.appendChild(panel); openBtn.focus(); };
      openBtn.onclick = () => { const app = document.querySelector(".app"); app.appendChild(panel); app.scrollTop = 0; panel.hidden = false; panel.querySelector("textarea")?.focus({ preventScroll: true }); app.scrollTop = 0; };
      document.getElementById("fd-close").onclick = close;
      panel.onclick = (e) => { if (e.target === panel) close(); };
    }
    document.querySelectorAll("[data-fd]:not([readonly])").forEach((el) => el.oninput = () => { st.fdDirty = true; fdState(); });
    const save = document.getElementById("fd-save");
    if (save) save.onclick = () => withBusy(save, "Saving…", saveUnitFindings);
    const grid = () => document.getElementById("ph-grid");
    const readData = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error("Could not read that file.")); r.readAsDataURL(f); });
    const bindAdd = () => {
      const MAX_PDF = 3 * 1024 * 1024;   // saved as text on the phone and on the server, so keep PDFs small
      document.querySelectorAll("[data-add-photo]").forEach((btn) => {
        const input = document.getElementById("ph-" + btn.dataset.addPhoto); if (!input) return;
        btn.onclick = () => input.click();
        input.onchange = async () => {
          const f = input.files && input.files[0]; input.value = ""; if (!f) return;
          const isPdf = btn.dataset.addPhoto === "pdf" || f.type === "application/pdf";
          let readNow = null;
          const lbl = isPdf ? "Uploading PDF…" : "Uploading…";
          await withBusy(btn, lbl, async () => { try {
            if (isPdf) {
              if (f.size > MAX_PDF) throw new Error("That PDF is over 3 MB. Attach a smaller one.");
              const url = namedPdfUrl(await readData(f), f.name), x0 = (await air.view()).find((v) => v.visit.id === st.formVisit), j0 = x0 && x0.jobs.find((q) => q.id === st.formJob);
              const stg = j0 ? pdfStageOf(j0) : "before", dup = j0 && unitPdfs(x0, j0, stg).some((p) => pdfPayload(p.image) === pdfPayload(url));
              if (!dup) { await air.addPhoto(st.formVisit, url, st.formJob, stg); await air.startVisit(st.formVisit); }
              st.fdSaved = true; toast(dup ? "That PDF is already attached to this unit." : "PDF saved for this unit.");
              readNow = { buf: await f.arrayBuffer(), name: f.name };
            } else {
              await air.addPhoto(st.formVisit, await shrinkPhoto(f), st.formJob);
              await air.startVisit(st.formVisit);
              st.fdSaved = true; toast("Photo saved for this unit.");
            }
          } catch (e) { toast(e.message || "Could not add the file."); } });
          const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob);
          if (j && grid()) { grid().innerHTML = photoGrid(x, j); bindAdd(); refreshPdfLists(x, j); }   // only the files redraw, typed text stays
          fdState();
          if (readNow) await pdfRead(readNow.buf, readNow.name);
        };
      });
    };
    bindAdd(); fdState(); wirePdfActions(); pdfRestore();
  }
  // The form was drawn again (for example after Save): show the panel only for the same unit, and re-mark the readings that still hold the PDF value.
  async function pdfRestore() {
    if (pdfUi.job !== st.formJob) { Object.assign(pdfUi, { job: st.formJob, set: null, res: null, filled: [], conflicts: [], unplaced: [], notes: false, msg: "", plan: null, busy: false }); return; }
    if (!pdfUi.res) return;
    const x = (await air.view()).find((v) => v.visit.id === st.formVisit), j = x && x.jobs.find((q) => q.id === st.formJob); if (!j) return;
    pdfPaint();
  }

  function shrinkPhoto(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Could not read that photo.")); };
      img.src = url;
    });
  }


  async function markUnitDone(ref, isDone) {
    const [vid, jid] = ref.split(":"), top = page.scrollTop;
    try {
      const x = (await air.view()).find((v) => v.visit.id === vid), j = x?.jobs.find((q) => q.id === jid);
      if (await air.setJobDone(vid, jid, isDone)) toast(isDone ? `${j?.equipment?.name || "Unit"} marked done.` : `${j?.equipment?.name || "Unit"} reopened.`);
    } catch (e) { alert(e.message); }
    await render(); page.scrollTop = top;
  }

  async function submitForReview(visitId) {
    const x = (await air.view()).find((v) => v.visit.id === visitId);
    if (!x || isLocked(x.visit)) { toast("This visit can't be submitted."); render(); return; }
    if (!x.jobs.length || !x.jobs.every(jobDone)) { alert("Finish every unit before submitting."); return; }
    await air.submitVisit(visitId);
    st.jobId = null;
    toast(navigator.onLine ? "Submitted. Sending to the website…" : "Submitted on this phone. It will reach the website when you're online.");
    render();
  }

  // Review actions change the shared status directly, so they need the server (and fail clearly if the report moved on).
  async function reviewAction(visitId, patch, doneMsg) {
    if (!navigator.onLine) { alert("Connect to the internet to do this."); return; }
    const { data, error } = await sb.from("service_visits").update(patch).eq("id", visitId).eq("state", "review").select("id");
    if (error) { alert(error.message); return; }
    if (!data || !data.length) { alert("This report is no longer waiting for review (it was changed on the website). Refreshing."); }
    else toast(doneMsg);
    st.reviewId = null;
    await air.sync("review");
    render();
  }
  const approveJob = (visitId) => reviewAction(visitId, { state: "approved", reviewed_by: st.user?.id, reviewed_at: new Date().toISOString() }, "Approved.");
  const returnJob = (visitId, notes) => reviewAction(visitId, { state: "draft", review_notes: notes || null, reviewed_by: st.user?.id, reviewed_at: new Date().toISOString() }, "Returned to the technician.");

  async function saveUnit() {
    const msg = document.getElementById("msg");
    const x = (await air.view()).find((v) => v.visit.id === st.formVisit);
    const j = x?.jobs.find((q) => q.id === st.formJob);
    if (!j) { msg.style.color = "#b42318"; msg.textContent = "This unit is no longer on this phone. Go back and sync."; return; }
    if (isLocked(x.visit)) { msg.style.color = "#b42318"; msg.textContent = "This visit is locked, so it can't be edited."; return; }
    let changed = 0;
    for (const el of document.querySelectorAll("[data-line]")) {
      const id = el.dataset.line, val = lineValue(el);
      const row = [...(j.checklist_lines || []), ...(j.after_lines || [])].find((c) => String(c.id) === id);
      if (!row || norm(row.value) === val) continue;
      if (await air.setLine(x.visit.id, id, val)) changed++;
    }
    if (pdfUi.job === st.formJob) {   // readings read from the PDF are written with the checklist
      for (const f of pdfUi.filled) {
        const row = stageLines(j).find((c) => c.key === f.key);
        const v = pdfStored(f); if (row && norm(row.value) !== v && await air.setLine(x.visit.id, String(row.id), v)) changed++;
      }
      if (pdfUi.filled.length) { pdfUi.done = true; pdfUi.res && pdfUi.set && pdfPaint(); }
    }
    if (!changed) { msg.style.color = "#6b7587"; msg.textContent = "✓ Up to date"; return; }
    await air.startVisit(x.visit.id);
    msg.style.color = "#6b7587";
    msg.textContent = navigator.onLine ? "● Saved · sending…" : "● Saved on phone · will sync";
    if (!navigator.onLine) return;
    let s = await air.sync("save");
    if (s.pending && s.code !== "failed") s = await air.sync("save");   // an edit made while a sync was running
    if (!document.getElementById("msg")) return;
    if (s.code === "synced") { msg.style.color = "#1a7f4b"; msg.textContent = "✓ Saved & synced"; }
    else if (s.conflicts) { msg.style.color = "#b42318"; msg.textContent = "Saved · check More › Sync"; }
    else { msg.style.color = "#6b7587"; msg.textContent = "● Saved on phone" }
  }

  // ---------- nav ----------
  function setNav() {
    const bs = [...nav.querySelectorAll("button")].filter((b) => !b.hidden);
    bs.forEach((b) => b.classList.toggle("on", b.dataset.tab === st.tab));
    let ind = nav.querySelector(".nav-ind");
    if (!ind) { ind = document.createElement("span"); ind.className = "nav-ind"; nav.appendChild(ind); }
    const i = bs.findIndex((b) => b.dataset.tab === st.tab);
    ind.style.width = `calc((100% - 8px) / ${bs.length || 1})`; ind.style.transform = `translateX(${Math.max(i, 0) * 100}%)`; ind.style.opacity = i < 0 ? "0" : "1";
  }

  // ---------- Add / Delete equipment (managers and senior technicians) ----------
  // Adding saves a new unit straight away. "Delete" follows the website's rule: the unit is decommissioned only after a
  // senior technician approves it (a manager requests it, a senior technician reviews the requests assigned to them).
  const canManageEquip = () => st.user && ["manager", "senior_tech"].includes(st.user.role);
  async function loadAdddel() {
    const [cl, ct, br, sn, pd] = await Promise.all([
      sb.from("clients").select("id,name").order("name").limit(1000),
      sb.from("equipment_categories").select("id,name").order("name"),
      sb.from("equipment_brands").select("id,name").order("name"),
      sb.from("profiles").select("id,full_name").eq("role", "senior_tech").order("full_name"),
      sb.from("equipment").select("id,name,model,serial_number,decommission_reason,clients(name),sublocations(name)").eq("status", "pending_decommission").eq("decommission_reviewer_id", st.user.id),
    ]);
    const bad = [cl, ct, br, sn, pd].find((r) => r.error);
    if (bad) throw new Error(bad.error.message);
    return { clients: cl.data || [], cats: ct.data || [], brands: br.data || [], seniors: sn.data || [], pending: pd.data || [] };
  }
  const opts = (rows, label, ph) => `<option value="">${esc(ph)}</option>` + rows.map((r) => `<option value="${esc(r.id)}">${esc(r[label])}</option>`).join("");
  function adddelView(d) {
    const isManager = st.user.role === "manager";
    const pending = st.user.role === "senior_tech" && d.pending.length ? `<div class="sec">Waiting for your approval</div>` + d.pending.map((e) => `<div class="item">
        <label>${esc(e.name)} · ${esc(e.clients?.name || "")}</label>
        <small>${esc(e.sublocations?.name || "")} ${e.serial_number ? "· ···" + esc(String(e.serial_number).slice(-4)) : ""}<br>Reason: ${esc(e.decommission_reason || "—")}</small>
        <div class="cf-b"><button class="btn" data-decide="${esc(e.id)}" data-to="active">Reject</button><button class="btn teal" data-decide="${esc(e.id)}" data-to="decommissioned">Approve</button></div></div>`).join("") : "";
    const del = isManager ? `<div class="sec">Delete a unit</div>
      <div class="item"><small>A senior technician must approve before the unit is removed.</small>
        <label for="dl-client">Location</label><select id="dl-client">${opts(d.clients, "name", "Select location…")}</select></div>
      <div class="item"><label for="dl-unit">Unit</label><select id="dl-unit"><option value="">Select a location first</option></select></div>
      <div class="item"><label for="dl-reason">Reason</label><input id="dl-reason" placeholder="e.g. Replaced / beyond repair"></div>
      <div class="item"><label for="dl-rev">Senior technician who will approve</label><select id="dl-rev">${opts(d.seniors, "full_name", "Select…")}</select></div>
      <div class="item"><button class="btn teal" id="dl-go" style="width:100%">Request delete</button></div>`
      : (st.user && st.user.role === "senior_tech" ? `<div class="sec">Delete a unit</div><div class="item"><small>As a senior technician you approve delete requests (listed above when there are any). Managers request them.</small></div>` : "");
    return `${pageHd("Add / Delete")}<div class="msg" id="ad-msg"></div>${pending ? `<div class="card">${pending}</div>` : ""}
      <div class="card"><div class="sec">Equipment info</div>
        <div class="item"><label for="ad-brand">Brand</label><input id="ad-brand" list="ad-brands" placeholder="e.g. Daikin, LG, Carrier"><datalist id="ad-brands">${d.brands.map((b) => `<option value="${esc(b.name)}">`).join("")}</datalist></div>
        <div class="item"><label for="ad-model">Model No.</label><input id="ad-model" placeholder="e.g. FTKF50TV"></div>
        <div class="item"><label for="ad-serial">Last 4 digits — Serial No.</label><input id="ad-serial" inputmode="numeric" maxlength="4" placeholder="e.g. 5678"></div>
        <div class="item"><label for="ad-date">Date purchased</label><input id="ad-date" type="date"></div>
        <div class="item"><label for="ad-type">Unit type</label><select id="ad-type">${opts(d.cats, "name", "Select type…")}</select><small>Selection list managed in the Equipment page</small></div>
        <div class="item"><label for="ad-client">Location</label><select id="ad-client">${opts(d.clients, "name", "Select location…")}</select></div>
        <div class="item"><label for="ad-sub">Sublocation</label><input id="ad-sub" placeholder="e.g. Conference Room A — 3rd Floor"></div>
        <div class="item"><button class="btn teal" id="ad-save" style="width:100%">Save Equipment Info</button></div></div>
      <div class="card">${del}</div>`;
  }
  function adMsg(t, ok) { const m = document.getElementById("ad-msg"); if (m) { m.style.color = ok ? "#1a7f4b" : "#b42318"; m.textContent = t; } toast(t); }
  async function saveEquipment() {
    const v = (id) => document.getElementById(id).value.trim(), d = st.ad;
    const brand = v("ad-brand"), model = v("ad-model"), last4 = v("ad-serial"), date = v("ad-date"), client = v("ad-client"), sub = v("ad-sub");
    if (!client) return adMsg("Choose the location.");
    if (!brand || !model) return adMsg("Enter the brand and model.");
    if (last4 && !/^\d{1,4}$/.test(last4)) return adMsg("The serial number is the last 4 digits only.");
    if (!navigator.onLine) return adMsg("Connect to the internet to save equipment.");
    let brandId = d.brands.find((b) => b.name.toLowerCase() === brand.toLowerCase())?.id;
    if (!brandId) {
      const r = await sb.from("equipment_brands").insert({ name: brand }).select("id").single();
      if (r.error) return adMsg(r.error.message);
      brandId = r.data.id;
    }
    let subId = null;
    if (sub) {
      const f = await sb.from("sublocations").select("id").eq("client_id", client).ilike("name", sub).limit(1);
      if (f.error) return adMsg(f.error.message);
      subId = f.data?.[0]?.id;
      if (!subId) { const r = await sb.from("sublocations").insert({ client_id: client, name: sub }).select("id").single(); if (r.error) return adMsg(r.error.message); subId = r.data.id; }
    }
    const row = { name: `${brand} ${model}`, client_id: client, brand_id: brandId, category_id: v("ad-type") || null, model, serial_number: last4 || null, install_year: date ? Number(date.slice(0, 4)) : null, sublocation_id: subId };
    const r = await sb.from("equipment").insert(row).select("id").single();
    if (r.error) return adMsg(r.error.code === "23505" ? "That sublocation already has a unit registered. Use a different sublocation." : r.error.message);
    st.ad = null; adMsg("Equipment saved.", true);
    refreshAdddel();
  }
  async function requestDelete() {
    const v = (id) => document.getElementById(id).value.trim();
    if (!v("dl-unit")) return adMsg("Choose the unit to delete.");
    if (!v("dl-reason")) return adMsg("Enter a reason.");
    if (!v("dl-rev")) return adMsg("Choose the senior technician who will approve.");
    const r = await sb.from("equipment").update({ status: "pending_decommission", decommission_reason: v("dl-reason"), decommission_reviewer_id: v("dl-rev"), decommission_requested_by: st.user.id }).eq("id", v("dl-unit")).eq("status", "active").select("id");
    if (r.error) return adMsg(r.error.message);
    if (!r.data?.length) return adMsg("That unit is no longer active (someone already changed it).");
    adMsg("Request sent. It will be deleted once the senior technician approves.", true);
    refreshAdddel();
  }
  async function decideDelete(id, to) {
    const r = await sb.from("equipment").update({ status: to }).eq("id", id).eq("status", "pending_decommission").eq("decommission_reviewer_id", st.user.id).select("id");
    if (r.error) return adMsg(r.error.message);
    if (!r.data?.length) return adMsg("This request was already decided or is not assigned to you.");
    adMsg(to === "decommissioned" ? "Approved. The unit is deleted." : "Rejected. The unit stays active.", true);
    refreshAdddel();
  }
  function wireAdddel() {
    const on = (id, fn, label) => { const el = document.getElementById(id); if (el) el.onclick = () => withBusy(el, label || "Working…", fn); };
    on("ad-save", saveEquipment, "Saving…"); on("dl-go", requestDelete, "Submitting…");
    page.querySelectorAll("[data-decide]").forEach((b) => b.onclick = () => withBusy(b, b.dataset.to === "active" ? "Rejecting…" : "Approving…", () => decideDelete(b.dataset.decide, b.dataset.to)));
    const dc = document.getElementById("dl-client");
    if (dc) dc.onchange = async () => {
      const u = document.getElementById("dl-unit"); u.innerHTML = `<option value="">Loading…</option>`;
      const r = dc.value ? await sb.from("equipment").select("id,name,serial_number,sublocations(name)").eq("client_id", dc.value).eq("status", "active").order("name").limit(500) : { data: [] };
      u.innerHTML = `<option value="">${(r.data || []).length ? "Select unit…" : "No active units here"}</option>` + (r.data || []).map((e) => `<option value="${esc(e.id)}">${esc(e.name)}${e.sublocations?.name ? " · " + esc(e.sublocations.name) : ""}${e.serial_number ? " · ···" + esc(String(e.serial_number).slice(-4)) : ""}</option>`).join("");
    };
  }

  // ---------- + Add Equipment (opens from a job) ----------
  // Saved unit: one Brand + Model list for this client; picking one fills the rest. The small + opens the manual form for a brand-new unit.
  const eqBrand = (e) => (e.equipment_brands && e.equipment_brands.name) || "";
  const eqLast4 = (e) => (e.serial_number ? String(e.serial_number).slice(-4) : "");
  const eqLabel = (e) => `${[eqBrand(e), e.model].filter(Boolean).join(" ") || e.name}${eqLast4(e) ? " · SN ending " + eqLast4(e) : ""}`;
  async function loadAddEq(x) {
    const cid = x.visit.client_id;
    let eq = null, brands = [], cats = [];
    if (navigator.onLine) {
      try {
        const [e, c, b] = await Promise.all([
          sb.from("equipment").select("id,name,model,serial_number,install_year,equipment_brands(name),equipment_categories(name),sublocations(name)").eq("client_id", cid).eq("status", "active").order("name").limit(500),
          sb.from("equipment_categories").select("id,name").order("name"), sb.from("equipment_brands").select("id,name").order("name")]);
        if (!e.error && !c.error && !b.error) { eq = e.data || []; cats = c.data || []; brands = b.data || []; }
      } catch (e) { /* offline or a bad connection: use the copy kept on the phone */ }
    }
    if (!eq) { const k = await air.unitCatalog(); eq = k.equip.filter((e) => e.client_id === cid); brands = k.brands; cats = k.cats; }
    // Units created on this phone and not sent yet are part of this client's list too (so they can be picked on other jobs and never created twice).
    const have = new Set(eq.map((e) => e.id));
    (lastVisits || []).filter((q) => q.visit.client_id === cid).forEach((q) => q.jobs.forEach((j) => { const e = j.equipment; if (e && e.id && !have.has(e.id)) { have.add(e.id); eq.push(e); } }));
    return { units: eq, all: eq, cats, brands };
  }
  function addEqView(x, d) {
    const c = x.visit.client_name || x.client?.name || x.visit.clients?.name || "";
    const head = `<button class="back" data-ae-back>← Back</button>`;
    const title = st.addEq.mode === "new" ? "Create new equipment" : "Add saved equipment";
    if (st.addEq.mode === "new") {
      return `${head}<div class="title">${title}</div><div class="msg" id="ae-msg"></div>
        <div class="card"><div class="sec">Equipment info</div>
          <div class="item"><label for="ae-brand">Brand</label><input id="ae-brand" list="ae-brands" placeholder="e.g. Daikin, LG, Carrier"><datalist id="ae-brands">${d.brands.map((b) => `<option value="${esc(b.name)}">`).join("")}</datalist></div>
          <div class="item"><label for="ae-model">Model No.</label><input id="ae-model" placeholder="e.g. FTKF50TV"></div>
          <div class="item"><label for="ae-serial">Last 4 digits — Serial No.</label><input id="ae-serial" inputmode="numeric" maxlength="4" placeholder="e.g. 5678"></div>
          <div class="item"><label for="ae-date">Date purchased</label><input id="ae-date" type="date"></div>
          <div class="item"><label for="ae-type">Unit type</label><select id="ae-type">${opts(d.cats, "name", "Select type…")}</select></div>
          <div class="item"><label>Location</label><input value="${esc(c)}" disabled></div>
          <div class="item"><label for="ae-sub">Sublocation</label><input id="ae-sub" placeholder="e.g. Conference Room A — 3rd Floor"></div>
          <small class="ae-note">A new unit is saved to this client's equipment list, so it can be picked on future jobs.</small>
          <div class="item"><button class="btn teal" id="ae-save" style="width:100%">Save &amp; Add to Job</button></div></div>`;
    }
    // Equipment already on this visit is worked out fresh on every draw, so Used / Available flips the moment a unit is added or removed.
    const onJob = new Set(x.jobs.map((j) => j.equipment && j.equipment.id).filter(Boolean));
    if (st.addEq.pick && onJob.has(st.addEq.pick)) st.addEq.pick = "";
    const sel = d.units.find((e) => e.id === st.addEq.pick);
    const ro = (label, val) => `<div class="item"><label>${label}</label><input value="${esc(val || "")}" disabled></div>`;
    const EQI = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="8" rx="2"/><path d="M6 10h12M7 17c1 1 1 2 0 3M12 17c1 1 1 2 0 3M17 17c1 1 1 2 0 3"/></svg>`;
    const rowsOf = (q) => d.units.filter((e) => !q || [eqLabel(e), e.name, e.sublocations?.name, e.equipment_categories?.name].join(" ").toLowerCase().includes(q)).map((e) => {
      const used = onJob.has(e.id), where = e.sublocations?.name || c || "";
      return `<button type="button" class="ae-opt${used ? " used" : ""}${sel && sel.id === e.id ? " on" : ""}" role="option" data-eq="${esc(e.id)}" aria-disabled="${used}" aria-selected="${!!(sel && sel.id === e.id)}"${used ? " disabled" : ""}><span class="ae-ic">${EQI}</span><span class="ae-tx"><b>${esc([eqBrand(e), e.model].filter(Boolean).join(" ") || e.name)}</b><small>${used ? "Used in: " : ""}${esc(where)}${eqLast4(e) ? " · SN ···" + esc(eqLast4(e)) : ""}</small></span><span class="ae-bd ${used ? "ok" : "av"}">${used ? "✓ Used" : "○ Available"}</span></button>`;
    }).join("") || `<div class="ae-none">${d.units.length ? "No saved equipment matches your search." : "No saved equipment for this client yet. Tap + to create one."}</div>`;
    st.addEq.rowsOf = rowsOf;
    return `${head}<div class="title">${title}</div><div class="msg" id="ae-msg"></div>
      <div class="card"><div class="sec">Brand + Model</div>
        <div class="item ae-pick"><div class="ae-cb" id="ae-cb"><button type="button" class="ae-trig" id="ae-trig" aria-haspopup="listbox" aria-expanded="false"><span class="${sel ? "" : "ae-ph"}">${esc(sel ? eqLabel(sel) : "Select saved equipment…")}</span><span class="ae-chev" aria-hidden="true">⌄</span></button>
          <div class="ae-pop" id="ae-pop" hidden><div class="ae-sr"><input id="ae-q" type="search" placeholder="Search saved equipment…" autocomplete="off" aria-label="Search saved equipment"></div><div class="ae-list" id="ae-list" role="listbox">${rowsOf("")}</div></div></div>
          <button type="button" class="ae-plus" id="ae-plus" aria-label="Create new equipment" title="Create new equipment">+</button></div>
        ${ro("Serial No.", sel ? (eqLast4(sel) ? "···" + eqLast4(sel) : "") : "")}
        ${ro("Purchase Date", sel ? (sel.install_year || "") : "")}
        ${ro("Unit Type", sel ? sel.equipment_categories?.name : "")}
        ${ro("Location", sel ? c : "")}
        ${ro("Sublocation", sel ? sel.sublocations?.name : "")}
        ${sel ? `<small class="ae-note">Saved details filled automatically.</small>` : ""}
        <div class="item"><button class="btn teal" id="ae-add" style="width:100%"${sel ? "" : " disabled"}>Add to Job</button></div></div>`;
  }
  async function renderAddEquipment(x) {
    if (!x) { st.addEq = null; return render(); }
    saveBar.hidden = true;
    const stale = () => !st.addEq;
    if (!st.addEq.data) {
      page.innerHTML = `<button class="back" data-ae-back>← Back</button><div class="title">Add Equipment</div><div class="notice">Loading…</div>`;
      page.querySelector("[data-ae-back]").onclick = closeAddEq;
      try { const d = await loadAddEq(x); if (stale()) return; st.addEq.data = d; }
      catch (e) { if (!stale()) page.innerHTML = `<button class="back" data-ae-back>← Back</button><div class="notice">Could not load equipment. ${esc(e.message || "")}</div>`, page.querySelector("[data-ae-back]").onclick = closeAddEq; return; }
    }
    page.innerHTML = addEqView(x, st.addEq.data);
    wireAddEq(x);
  }
  function closeAddEq() { st.addEq = null; render(); }
  function aeMsg(t, ok) { const m = document.getElementById("ae-msg"); if (m) { m.style.color = ok ? "var(--ok)" : "var(--bad)"; m.textContent = t; } toast(t); return { ok: false, message: t }; }
  function wireAddEq(x) {
    const d = st.addEq.data, vid = x.visit.id;
    page.querySelector("[data-ae-back]").onclick = closeAddEq;
    const trig = document.getElementById("ae-trig"), pop = document.getElementById("ae-pop"), q = document.getElementById("ae-q"), list = document.getElementById("ae-list");
    if (trig) {
      const setOpen = (o) => { pop.hidden = !o; trig.setAttribute("aria-expanded", String(o)); if (o) { q.value = ""; list.innerHTML = st.addEq.rowsOf(""); setTimeout(() => { try { q.focus({ preventScroll: true }); } catch (e) { q.focus(); } }, 0); const sc = list.querySelector(".on"); if (sc) sc.scrollIntoView({ block: "nearest" }); } };
      trig.onclick = () => setOpen(pop.hidden);
      q.oninput = () => { list.innerHTML = st.addEq.rowsOf(q.value.trim().toLowerCase()); };
      list.onclick = (ev) => { const b = ev.target.closest("[data-eq]"); if (!b || b.disabled) return; st.addEq.pick = b.dataset.eq; page.innerHTML = addEqView(x, d); wireAddEq(x); };
      const esc1 = (ev) => { if (!document.body.contains(trig)) return document.removeEventListener("keydown", esc1, true); if (ev.key === "Escape" && !pop.hidden) { setOpen(false); trig.focus(); } };
      document.addEventListener("keydown", esc1, true);
      const away = (ev) => { if (!document.body.contains(trig)) return document.removeEventListener("pointerdown", away, true); if (!pop.hidden && !document.getElementById("ae-cb").contains(ev.target)) setOpen(false); };
      document.addEventListener("pointerdown", away, true);
    }
    const plus = document.getElementById("ae-plus");
    if (plus) plus.onclick = () => { st.addEq.mode = "new"; page.innerHTML = addEqView(x, d); wireAddEq(x); };
    const done = (r, msg) => { if (!r.ok) return aeMsg(r.message); toast(msg); st.addEq = null; render(); };
    // After "Save & Add to Job": straight back to this job's details, where the new unit is already listed (nothing to pick again).
    const toJob = (msg) => { st.addEq = null; st.vjobs = null; st.tab = "jobs"; st.jobId = vid; st.eqFilter = "all"; st.jdInfo = false; render(); toast(msg); };
    const add = document.getElementById("ae-add");
    if (add) add.onclick = () => withBusy(add, "Adding…", async () => {
      if (!st.addEq.pick) return aeMsg("Choose the equipment.");
      if (x.jobs.some((j) => j.equipment && j.equipment.id === st.addEq.pick)) return aeMsg("That equipment is already on this visit.");
      const u = d.units.find((e) => e.id === st.addEq.pick);
      done(await air.addUnitToVisit(vid, { equipmentId: st.addEq.pick, display: u ? { name: u.name, model: u.model, serial_number: u.serial_number, install_year: u.install_year, sublocation: u.sublocations?.name || "", brand: eqBrand(u) } : {} }), "Unit added. It is saved on this phone and shows in the list.");
    });
    const save = document.getElementById("ae-save");
    if (save) save.onclick = async () => { let fin = ""; await withBusy(save, "Saving…", async () => {
      const v = (id) => document.getElementById(id).value.trim();
      const brand = v("ae-brand"), model = v("ae-model"), last4 = v("ae-serial"), date = v("ae-date"), sub = v("ae-sub"), cid = x.visit.client_id;
      if (!brand || !model) return aeMsg("Enter the brand and model.");
      if (last4 && !/^\d{1,4}$/.test(last4)) return aeMsg("The serial number is the last 4 digits only.");
      const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
      // No duplicates: the same brand + model (+ serial ending) already saved for this client is reused, not created again.
      const dup = d.all.find((e) => (!eqBrand(e) || same(eqBrand(e), brand)) && same(e.model, model) && (last4 ? eqLast4(e) === last4 : (!eqLast4(e) && same(e.sublocations?.name, sub))));
      if (dup) {
        const r = await air.addUnitToVisit(vid, { equipmentId: dup.id, display: { name: dup.name, model: dup.model, serial_number: dup.serial_number, install_year: dup.install_year, sublocation: dup.sublocations?.name || "", brand: eqBrand(dup) } });
        if (!r.ok) return aeMsg(r.message);
        fin = r.already ? "That equipment is already on this job." : "Equipment created and added to job successfully."; return r;
      }
      if (sub && d.all.some((e) => same(e.sublocations?.name, sub))) return aeMsg("That sublocation already has a unit registered. Pick the unit from the saved list, or use a different sublocation.");
      const year = date ? Number(date.slice(0, 4)) : null;
      const r = await air.addUnitToVisit(vid, { newEq: { brand, model, last4, year, categoryId: v("ae-type") || null, sublocation: sub }, display: { name: `${brand} ${model}`, model, serial_number: last4 || null, install_year: year, sublocation: sub, brand } });
      if (!r.ok) return aeMsg(r.message);
      fin = "Equipment created and added to job successfully."; return r;
    }); if (fin) toJob(fin); };
  }
  async function refreshAdddel() {
    try { st.ad = await loadAdddel(); } catch (e) { return; }
    if (st.tab === "adddel") { page.innerHTML = adddelView(st.ad); wireAdddel(); }
  }

  // ---------- Add Job: the jobs added under this visit (list, add, edit). Saved on the phone first, sent when online. ----------
  const closeVJobs = () => { st.vjobs = null; render(); };
  function vjMsg(t, ok) { const m = document.getElementById("vj-msg"); if (m) { m.style.color = ok ? "var(--ok)" : "var(--bad)"; m.textContent = t; } }
  function renderVJobs(x) {
    if (!x) { st.vjobs = null; return render(); }
    saveBar.hidden = true;
    const V = st.vjobs, list = x.vjobs || [], locked = isLocked(x.visit), c = x.visit.clients || {};
    const head = `<button class="back" data-vj-back>← ${V.edit && V.edit !== "new" ? "Jobs on this visit" : "Back"}</button>`;
    if (V.edit) {
      const cur = V.edit === "new" ? null : list.find((j) => j.id === V.edit);
      page.innerHTML = `${head}<div class="title">${cur ? "Edit job" : "Add Job"}</div><div class="msg" id="vj-msg"></div>
        <div class="card"><div class="sec">${esc(c.name || "Visit")} · ${esc(x.visit.reference || "")}</div>
          <div class="item"><label for="vj-title">Job</label><input id="vj-title" value="${esc(V.title ?? (cur ? cur.title : ""))}" placeholder="e.g. Replace capacitor, Clean drain line"></div>
          <div class="item"><label for="vj-details">Details (optional)</label><textarea id="vj-details" rows="4" placeholder="What needs to be done, or what was found">${esc(V.details ?? (cur ? cur.details || "" : ""))}</textarea></div>
          ${cur ? `<small class="ae-note">${esc(whoWhen("Added by", cur.created_by_name, cur.created_at))}${cur.updated_by_name ? " · " + esc(whoWhen("Last edited by", cur.updated_by_name, cur.updated_at)) : ""}</small>` : `<small class="ae-note">Saved on this phone right away. It is sent to the website when you are online.</small>`}
          <div class="item"><button class="btn teal" id="vj-save" style="width:100%">${cur ? "Save changes" : "Save job"}</button></div></div>`;
      page.querySelector("[data-vj-back]").onclick = () => { if (!cur) return closeVJobs(); V.edit = null; V.title = V.details = undefined; render(); };
      const sv = document.getElementById("vj-save");
      sv.onclick = () => withBusy(sv, "Saving…", async () => {
        try { await air.saveVisitJob(x.visit.id, { id: cur ? cur.id : null, title: document.getElementById("vj-title").value, details: document.getElementById("vj-details").value }); }
        catch (e) { return vjMsg(e.message || "Could not save the job."); }
        toast(cur ? "Job updated." : "Job saved."); if (!cur) return closeVJobs(); V.edit = null; V.title = V.details = undefined; render();
      });
      return;
    }
    const rows = list.slice().reverse().map((j) => `<div class="card"><div class="item"><b>${esc(j.title)}</b>${j._pending ? ` <span class="pend-tag">● not sent</span>` : ""}${j.details ? `<div class="sub" style="margin-top:4px;white-space:pre-wrap">${esc(j.details)}</div>` : ""}
        <div class="sub" style="margin-top:6px">${esc(whoWhen("Added by", j.created_by_name, j.created_at))}${j.updated_by_name && j.updated_at !== j.created_at ? "<br>" + esc(whoWhen("Edited by", j.updated_by_name, j.updated_at)) : ""}</div>
        ${locked ? "" : `<button type="button" class="jd-reopen" style="margin-top:8px" data-vj-edit="${esc(j.id)}">Edit</button>`}</div></div>`).join("");
    page.innerHTML = `${head}<div class="title">Jobs on this visit</div><div class="sub" style="margin:0 2px 10px">${esc(c.name || "")} · ${esc(x.visit.reference || "")}</div>
      ${rows || `<div class="notice">No jobs added to this visit yet.</div>`}
      ${locked ? `<div class="notice">This visit is locked, so jobs can't be added.</div>` : ""}
      <div class="card st-group">${locked ? "" : setRow('id="vj-add"', "job", "Add job", "Add a job to this visit", GO)}${canConcern() ? setRow('id="vj-new"', "visit", "New job", "Create a separate job for this client", GO) : setRow('id="vj-new"', "visit", "New service visit", "Create a separate visit instead", GO)}</div>`;
    page.querySelector("[data-vj-back]").onclick = closeVJobs;
    const add = document.getElementById("vj-add"); if (add) add.onclick = () => { V.edit = "new"; render(); };
    page.querySelectorAll("[data-vj-edit]").forEach((b) => b.onclick = () => { V.edit = b.dataset.vjEdit; render(); });
    document.getElementById("vj-new").onclick = () => { const cid = x.visit.client_id || ""; st.vjobs = null; if (canConcern()) st.concern = { data: null, client: cid }; else st.newJob = { data: null, client: cid, picks: [] }; render(); };
  }

  // ---------- Edit a unit that was added from the phone on this visit ----------
  function renderUEdit(x) {
    const U = st.uedit, j = x && x.jobs.find((q) => q.id === U.jobId);
    if (!j) { st.uedit = null; return render(); }
    saveBar.hidden = true;
    const e = j.equipment || {};
    page.innerHTML = `<button class="back" data-ue-back>← Back</button><div class="title">Edit unit</div><div class="msg" id="ue-msg"></div>
      <div class="card"><div class="sec">${esc([e.equipment_brands && e.equipment_brands.name, e.model].filter(Boolean).join(" ") || e.name || "Unit")}</div>
        <div class="item"><label for="ue-model">Model No.</label><input id="ue-model" value="${esc(e.model || "")}"></div>
        <div class="item"><label for="ue-serial">Last 4 digits — Serial No.</label><input id="ue-serial" inputmode="numeric" maxlength="4" value="${esc(e.serial_number ? String(e.serial_number).slice(-4) : "")}"></div>
        <div class="item"><label for="ue-year">Year purchased</label><input id="ue-year" inputmode="numeric" maxlength="4" value="${esc(e.install_year || "")}"></div>
        <div class="item"><label for="ue-sub">Sublocation</label><input id="ue-sub" value="${esc(e.sublocations && e.sublocations.name || "")}"></div>
        <small class="ae-note">${esc(whoWhen("Added by", j.added_by_name, j.added_at))}${j.updated_by_name && j.updated_by_name !== j.added_by_name ? " · " + esc("Last edited by " + j.updated_by_name) : ""}</small>
        <div class="item"><button class="btn teal" id="ue-save" style="width:100%">Save changes</button></div></div>`;
    const back = () => { st.uedit = null; st.jobId = x.visit.id; render(); };
    page.querySelector("[data-ue-back]").onclick = back;
    const sv = document.getElementById("ue-save"), msg = (t) => { const m = document.getElementById("ue-msg"); m.style.color = "var(--bad)"; m.textContent = t; };
    sv.onclick = () => withBusy(sv, "Saving…", async () => {
      const g = (id) => document.getElementById(id).value.trim(), model = g("ue-model"), serial = g("ue-serial"), year = g("ue-year");
      if (!model) return msg("Enter the model.");
      if (serial && !/^\d{1,4}$/.test(serial)) return msg("The serial number is the last 4 digits only.");
      if (year && !/^\d{4}$/.test(year)) return msg("Enter the year as 4 digits, e.g. 2023.");
      try { await air.editUnit(x.visit.id, j.id, { model, serial_number: serial, install_year: year, sublocation: g("ue-sub") }); } catch (er) { return msg(er.message || "Could not save the unit."); }
      toast("Unit updated."); back();
    });
  }

  // ---------- New Concern (same fields and the same service_visits row as the website's "+ New Concern") ----------
  // Senior Technicians and Admins only, like the website. Works offline: the concern is queued and sent when online.
  const canConcern = () => ["manager", "senior_tech"].includes(st.user && st.user.role);
  function closeConcern() { const back = st.concern && st.concern.back; st.concern = null; if (back) st.jobId = back; render(); }
  function ncClientLabel(clients) {
    const count = new Map(); clients.forEach((c) => { const k = (c.name || "").trim().toLowerCase(); count.set(k, (count.get(k) || 0) + 1); });
    const lab = (c) => `${c.is_new ? "NEW · " : ""}${c.name}${count.get((c.name || "").trim().toLowerCase()) > 1 && c.address ? ` — ${c.address}` : ""}`;
    const fresh = clients.filter((c) => c.is_new).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    return [...fresh, ...clients.filter((c) => !c.is_new)].map((c) => ({ id: c.id, label: lab(c) }));
  }
  async function renderConcern() {
    saveBar.hidden = true;
    const stale = () => !st.concern, C = st.concern;
    if (!canConcern()) { st.concern = null; return render(); }
    if (!C.data) {
      page.innerHTML = `<button class="back" data-nc-back>← Back</button><div class="title">Add Job</div><div class="notice">Loading clients and technicians…</div>`;
      page.querySelector("[data-nc-back]").onclick = closeConcern;
      const d = await air.concernSetup(); if (stale()) return;
      if (!d) { page.innerHTML = `<button class="back" data-nc-back>← Back</button><div class="title">Add Job</div><div class="notice">Open Add Job once while online so the client and technician lists can be saved on this phone.</div>`; page.querySelector("[data-nc-back]").onclick = closeConcern; return; }
      C.data = d;
    }
    const d = C.data, seniors = d.techs.filter((t) => t.role === "senior_tech");
    const opts = (list, cur, none) => `<option value="">${none}</option>` + list.map((t) => `<option value="${esc(t.id)}" ${t.id === cur ? "selected" : ""}>${esc(t.full_name)}</option>`).join("");
    page.innerHTML = `<button class="back" data-nc-back>← Back</button><div class="title">Add Job</div><div class="msg" id="nc-msg"></div>
      <div class="card"><div class="sec">Where</div>
        <div class="item"><label for="nc-client">Client *</label><select id="nc-client"><option value="">— Choose a client —</option>${ncClientLabel(d.clients).map((c) => `<option value="${esc(c.id)}" ${C.client === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select></div></div>
      <div class="card"><div class="sec">Technicians</div>
        <div class="item"><label for="nc-senior">Senior Technician</label><select id="nc-senior">${opts(seniors, C.senior, "— Unassigned —")}</select></div>
        <div class="item"><label for="nc-field">Field Technician</label><select id="nc-field">${opts(d.techs, C.field, "— Unassigned —")}</select></div></div>
      <div class="card"><div class="sec">Preferred schedule</div>
        <div class="item nc-two"><div><label for="nc-date">Preferred date</label><input id="nc-date" type="date" value="${esc(C.date || "")}"></div><div><label for="nc-time">Preferred time</label><input id="nc-time" type="time" value="${esc(C.time || "")}"></div></div></div>
      <div class="nc-btns"><button class="btn teal" id="nc-save">Save</button><button class="btn" id="nc-cancel">Cancel</button></div>
      <small class="ae-note">Choose a technician and a date and time to assign it straight away. Leave them empty to save it as an unassigned job.</small>
      ${navigator.onLine ? "" : `<small class="ae-note">You are offline. The job is saved on this phone and sent when you reconnect.</small>`}`;
    const g = (id) => document.getElementById(id);
    const keep = () => { C.client = g("nc-client").value; C.senior = g("nc-senior").value; C.field = g("nc-field").value; C.date = g("nc-date").value; C.time = g("nc-time").value; };
    page.querySelector("[data-nc-back]").onclick = closeConcern; g("nc-cancel").onclick = closeConcern;
    // What is typed stays when you go back and forward, not only when you press Save.
    ["nc-client", "nc-senior", "nc-field", "nc-date", "nc-time"].forEach((id) => { g(id).addEventListener("input", () => { g(id).classList.remove("is-invalid"); g("nc-msg").textContent = ""; keep(); }); g(id).addEventListener("change", keep); });
    const go = (assign) => (e) => withBusy(e.currentTarget, "Saving…", async () => {
      keep();
      try { await air.createConcern({ client_id: C.client, senior_id: C.senior, field_id: C.field, field_name: (d.techs.find((t) => t.id === C.field) || {}).full_name, date: C.date, time: C.time, assign }); }
      catch (er) { const m = g("nc-msg"); m.style.color = "var(--bad)"; m.textContent = er.message || "Could not save the job.";
        const t = String(er.message || "").toLowerCase();   // point at the field that needs attention
        const bad = [t.includes("client") && "nc-client", /date|time/.test(t) && !t.includes("technician") && "nc-date", /date|time/.test(t) && "nc-time", t.includes("technician") && "nc-senior", t.includes("technician") && "nc-field"].filter(Boolean);
        bad.forEach((id) => { const f = g(id); if (f) { f.classList.remove("is-invalid"); void f.offsetWidth; f.classList.add("is-invalid"); } });
        m.scrollIntoView({ block: "nearest" }); return { ok: false }; }
      toast(navigator.onLine ? "Job saved." : "Job saved on this phone. It will send when you are online."); closeConcern(); return { ok: true };
    });
    g("nc-save").onclick = go(false);
  }

  // ---------- + New Service Job (create a visit for a client from the phone) ----------
  const pad2 = (n) => String(n).padStart(2, "0");
  function closeNewJob() { st.newJob = null; render(); }
  function njMsg(t, ok) { const m = document.getElementById("nj-msg"); if (m) { m.style.color = ok ? "var(--ds-ok)" : "var(--bad)"; m.textContent = t; } toast(t); return ok ? { ok: true } : { ok: false }; }
  async function loadNewJob() {
    const r = await sb.from("clients").select("id,name,address").order("name").limit(2000);
    if (r.error) throw new Error(r.error.message);
    return { clients: r.data || [] };
  }
  async function renderNewJob() {
    saveBar.hidden = true;
    const stale = () => !st.newJob;
    if (!st.newJob.data) {
      page.innerHTML = `<button class="back" data-nj-back>← Back</button><div class="title">New Service Job</div><div class="notice">${navigator.onLine ? "Loading clients…" : "Connect to the internet to create a service job."}</div>`;
      page.querySelector("[data-nj-back]").onclick = closeNewJob;
      if (!navigator.onLine) return;
      try { const d = await loadNewJob(); if (stale()) return; st.newJob.data = d; }
      catch (e) { if (!stale()) { page.innerHTML = `<button class="back" data-nj-back>← Back</button><div class="notice">Could not load clients. ${esc(e.message || "")}</div>`; page.querySelector("[data-nj-back]").onclick = closeNewJob; } return; }
    }
    const j = st.newJob, d = j.data, now = new Date(Date.now() + 8 * 3600e3), iso = now.toISOString();
    const defDate = j.date || iso.slice(0, 10), defTime = j.time || `${pad2(now.getUTCHours())}:00`;
    page.innerHTML = `<button class="back" data-nj-back>← Back</button><div class="title">New Service Job</div><div class="msg" id="nj-msg"></div>
      <div class="card"><div class="sec">Job info</div>
        <div class="item"><label for="nj-client">Client</label><select id="nj-client"><option value="">Select client…</option>${d.clients.map((c) => `<option value="${esc(c.id)}" ${j.client === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
        <div class="item"><label for="nj-date">Date</label><input id="nj-date" type="date" value="${esc(defDate)}"></div>
        <div class="item"><label for="nj-time">Time</label><input id="nj-time" type="time" value="${esc(defTime)}"></div>
        <div class="item"><label for="nj-concern">Concern / work to do</label><input id="nj-concern" value="${esc(j.concern || "")}" placeholder="e.g. Routine maintenance, AC not cooling"></div></div>
      <div class="card">
        <div class="item"><button class="btn teal" id="nj-save" style="width:100%">Create Service Job</button></div>
        <small class="ae-note">The job is assigned to you and appears in your Jobs list. It starts with no units. Add them from the job when you need them.</small></div>`;
    wireNewJob();
  }
  function wireNewJob() {
    const j = st.newJob;
    page.querySelector("[data-nj-back]").onclick = closeNewJob;
    const keep = () => { j.date = document.getElementById("nj-date").value; j.time = document.getElementById("nj-time").value; j.concern = document.getElementById("nj-concern").value; };
    ["nj-date", "nj-time", "nj-concern"].forEach((id) => document.getElementById(id).addEventListener("input", keep));
    document.getElementById("nj-client").onchange = (e) => { keep(); j.client = e.target.value; renderNewJob(); };
    const save = document.getElementById("nj-save");
    save.onclick = () => withBusy(save, "Creating…", async () => {
      keep();
      if (!j.client) return njMsg("Choose the client.");
      if (!j.date || !j.time) return njMsg("Set the date and time.");
      if (!navigator.onLine) return njMsg("Connect to the internet to create a service job.");
      const at = `${j.date}T${j.time}:00+08:00`, end = new Date(new Date(at).getTime() + 2 * 3600e3).toISOString();
      const ref = "SJ-" + new Date().toISOString().slice(2, 10).replace(/-/g, "") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
      const base = { reference: ref, client_id: j.client, technician_id: st.user.id, technician_name: st.user.name || null, visit_date: at, scheduled_at: at, scheduled_end_at: end,
        service_details: (j.concern || "").trim() || "Service visit", dispatch_status: "scheduled", state: "draft", assigned_at: new Date().toISOString() };
      let r = await sb.from("service_visits").insert(base).select("id").single();
      if (r.error && /assigned_at|scheduled_end_at|column/i.test(r.error.message || "")) { const { assigned_at, scheduled_end_at, ...older } = base; r = await sb.from("service_visits").insert(older).select("id").single(); }
      if (r.error) return njMsg(r.error.message);
      const vid = r.data.id;
      try { await air.sync("newjob"); } catch (e) { /* the next sync brings it in */ }
      toast("Service job created."); st.newJob = null; render();
    });
  }

  function buildNav() {
    const role = st.user?.role || "tech";
    const svgJobs = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11h6M9 15h6"/></svg>`;
    const svgUnits = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
    const svgHistory = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    const svgReview = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>`;
    const svgMore = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>`;
    const svgAdd = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>`;
    const all = [
      { id: "jobs", svg: svgJobs, label: "Jobs" },
      { id: "review", svg: svgReview, label: "Review" },
      { id: "units", svg: svgUnits, label: "Units" },
      { id: "history", svg: svgHistory, label: "History" },
      { id: "adddel", svg: svgAdd, label: "Add/Delete" },
      { id: "more", svg: svgMore, label: "More" },
    ];
    // Everyone (technician, senior technician, manager): Jobs | Units | History | More
    // The Review screen is still in the app but has no tab for now.
    // Add/Delete (equipment) has no tab: managers and senior techs reach it from the "+ Add Equipment" button on a job.
    const tabs = [all[0], all[2], all[3], all[5]];
    nav.innerHTML = tabs.map(t => `<button data-tab="${t.id}">${t.svg}${esc(t.label)}</button>`).join("");
    nav.querySelectorAll("button").forEach((b) => b.onclick = async () => {
      if (st.formJob != null) { if (st.fdDirty && !confirm("Findings for this unit are not saved yet. Leave anyway?")) return; if (page.querySelector("[data-line]")) { try { await saveUnit(); } catch (e) {} } }
      if (b.dataset.tab === "units" && st.tab === "units") { st.uc = null; st.ueq = null; st.etab = null; st.rsec = null; st.usub = null; st.usearch2 = ""; }
      st.tab = b.dataset.tab;
      st.formJob = null; st.jobId = null; st.reviewId = null; st.formVisit = null; st.equip = null; st.histReport = null;
      closeSheet(); render();
    });
  }

  // ---------- render ----------
  // Moving between screens: forward slides in from the right, back from the left, a tab change fades.
  // Each screen remembers where it was scrolled, so Back lands exactly where you left.
  const navStack = [], scrollAt = new Map(); let curKey = null;
  function screenKey() {
    if (st.concern) return "concern";
    if (st.newJob) return "newjob";
    if (st.vjobs) return "vjobs:" + st.vjobs.visitId + ":" + (st.vjobs.edit || "");
    if (st.uedit) return "uedit:" + st.uedit.jobId;
    if (st.addEq) return "addeq";
    if (st.quote) return "quote";
    if (st.formVisit != null && st.formJob != null) return "unit:" + st.formJob;
    if (st.reviewId != null) return "review:" + st.reviewId;
    if (st.jobId != null) return "job:" + st.jobId;
    if (st.tab === "history" && st.histReport) return "histreport";
    return "tab:" + st.tab;
  }
  async function render() {
    const before = curKey;
    if (before) scrollAt.set(before, page.scrollTop);
    await renderScreen();
    const key = screenKey();
    if (key === before) return;   // the same screen refreshing (a sync, a filter): no movement
    let dir = "";
    if (key.startsWith("tab:")) { navStack.length = 0; navStack.push(key); dir = !before ? "" : before.startsWith("tab:") ? "tab" : "back"; }
    else { const i = navStack.lastIndexOf(key); if (i >= 0) { navStack.length = i + 1; dir = "back"; } else { navStack.push(key); dir = "fwd"; } }
    curKey = key;
    page.classList.remove("nav-fwd", "nav-back", "nav-tab");
    if (dir) { void page.offsetWidth; page.classList.add("nav-" + dir); }
    if (dir === "fwd") page.scrollTop = 0; else if (scrollAt.has(key)) page.scrollTop = scrollAt.get(key);
  }
  async function renderScreen() {
    const visits = await cachedVisits();
    lastVisits = visits;
    const byId = (id) => visits.find((v) => v.visit.id === id);
    hideSplash();
    setNav();
    saveBar.hidden = true; saveBar.classList.remove("steps"); saveBar.style.bottom = "";
    nav.hidden = false;

    if (st.concern) { nav.hidden = true; renderConcern(); return; }
    if (st.newJob) { nav.hidden = true; renderNewJob(); return; }
    if (st.vjobs) { nav.hidden = true; renderVJobs(byId(st.vjobs.visitId)); return; }
    if (st.uedit) { nav.hidden = true; renderUEdit(byId(st.uedit.visitId)); return; }
    // "+ Add Equipment" screen (opens straight from a job)
    if (st.addEq) { nav.hidden = true; renderAddEquipment(byId(st.addEq.visitId)); return; }
    // Quotation page (single page, opens from Job Details)
    if (st.quote) { nav.hidden = true; renderQuote(byId(st.quote.visitId)); return; }

    // Unit form (highest priority — hides nav)
    const fx = st.formVisit != null ? byId(st.formVisit) : null, fj = fx && fx.jobs.find((q) => q.id === st.formJob);
    if (fj) {
      nav.hidden = false; saveBar.hidden = false;
      page.innerHTML = unitForm(fx, fj);
      const locked = isLocked(fx.visit);
      page.querySelector("[data-back-unit]").onclick = () => leaveUnit();
      wireUnitFindings(); wireReadings(locked);
      return;
    }
    if (st.formVisit != null) { st.formJob = null; st.formVisit = null; }   // that unit is gone from this phone

    // Review detail (senior tech)
    if (st.reviewId != null && byId(st.reviewId)) {
      page.innerHTML = reviewDetailView(byId(st.reviewId));
      bindPage(visits);
      return;
    }

    // Job detail
    if (st.jobId != null && byId(st.jobId)) {
      page.innerHTML = jobDetailView(byId(st.jobId));
      bindPage(visits);
      return;
    }

    // Tab routing
    if (st.tab === "review") page.innerHTML = reviewView(visits);
    else if (st.tab === "units") { await renderUnitsArea(visits); return; }
    else if (st.tab === "history") {
      if (st.histReport) { await renderHistReport(); return; }
      const cached = { counts: (await kvGet("unitCounts")) || {}, last: (await kvGet("unitLast")) || {}, past: await kvGet("unitVisits") }, registry = (await kvGet("registry")) || [];
      page.innerHTML = historyView(visits, cached, registry);
      wireHistory();
      const ids = [...new Set(historyUnits(visits, registry).map((u) => u.eq.id))];
      fetchUnitVisitCounts(ids).then((c) => {
        if (st.tab !== "history" || st.formJob != null || st.histReport || !st.histData) return;
        st.histData.loading = false; st.histFetched = true;
        if (c) st.histData.info = c;
        if (c && st.histClient == null && !st.histQ) { page.innerHTML = historyView(visits, c, registry); wireHistory(); return; }   // first time: open on a client that has history
        histRepaint();
      }).catch(() => { if (st.histData) { st.histData.loading = false; histRepaint(); } });
    }
    else if (st.tab === "adddel" && st.user) {
      page.innerHTML = st.ad ? adddelView(st.ad) : `${pageHd("Add / Delete")}<div class="notice">${navigator.onLine ? "Loading…" : "Connect to the internet to add or delete equipment."}</div>`;
      if (st.ad) wireAdddel();
      else if (navigator.onLine) loadAdddel().then((d) => { st.ad = d; if (st.tab === "adddel") { page.innerHTML = adddelView(d); wireAdddel(); } }).catch((e) => { if (st.tab === "adddel") page.innerHTML = `${pageHd("Add / Delete")}<div class="notice">${esc(e.message)}</div>`; });
      return;
    }
    else if (st.tab === "more") page.innerHTML = moreView(visits);
    else {
      const top = st.jobScrollReset ? 0 : page.querySelector(".jobs-top") ? page.scrollTop : (st.jobsScroll || 0);
      st.jobScrollReset = false; st.jobsScroll = 0;
      page.innerHTML = jobsView(visits);
      page.scrollTop = top;
    }

    bindPage(visits);
  }

  // ---------- Jobs list: search, date filter, results ----------
  let lastVisits = [];
  function openJobCard(b) { if (page.querySelector(".jobs-top")) st.jobsScroll = page.scrollTop; st.jobId = b.dataset.job; st.eqFilter = "all"; st.jdInfo = false; render(); }
  function showAllJobs() { st.jobQuery = ""; st.jobFilter = "all"; st.jobFilterPicked = true; st.jobScrollReset = true; render(); }
  function paintJobs(visits) {
    const box = document.getElementById("job-results"); if (!box) return;
    box.innerHTML = jobResults(visits);
    const c = jobChipCounts(visits);
    page.querySelectorAll(".jf-btn").forEach((b) => { const n = b.querySelector(".jf-n"); if (n && c[b.dataset.filter] != null) n.textContent = c[b.dataset.filter]; });
    box.querySelectorAll("[data-job]").forEach((b) => b.onclick = () => openJobCard(b));
    const cl = box.querySelector("[data-jclear]"); if (cl) cl.onclick = showAllJobs;
  }
  function bindJobs() {
    page.querySelectorAll("[data-filter]").forEach((b) => b.onclick = () => {
      const m = b.dataset.filter;
      st.jobFilter = m; st.jobFilterPicked = true; st.jobScrollReset = true;
      if (m === "custom" && !st.jobFrom && !st.jobTo) { const e = new Date(); e.setDate(e.getDate() + 7); st.jobFrom = ymd(new Date()); st.jobTo = ymd(e); }   // a week from today to start with
      render();
    });
    const q = document.getElementById("job-q"), qx = document.getElementById("job-qx");
    if (q) {
      q.oninput = () => { st.jobQuery = q.value; qx.hidden = !q.value; paintJobs(lastVisits); };
      q.onkeydown = (e) => { if (e.key === "Enter") q.blur(); };   // closes the keyboard so the results are fully visible
      qx.onclick = () => { st.jobQuery = ""; q.value = ""; qx.hidden = true; paintJobs(lastVisits); q.focus(); };
    }
    const from = document.getElementById("job-from"), to = document.getElementById("job-to");
    if (from && to) {
      const changed = (fromChanged) => {
        st.jobFrom = from.value; st.jobTo = to.value;
        if (st.jobFrom && st.jobTo && st.jobFrom > st.jobTo) { if (fromChanged) st.jobTo = st.jobFrom; else st.jobFrom = st.jobTo; from.value = st.jobFrom; to.value = st.jobTo; }
        to.min = st.jobFrom; from.max = st.jobTo;
        paintJobs(lastVisits);
      };
      from.onchange = () => changed(true); to.onchange = () => changed(false);
    }
    const cl = page.querySelector("[data-jclear]"); if (cl) cl.onclick = showAllJobs;
  }

  // "+ Add Equipment" on a job, review or history screen opens the Add / Delete page.
  function wireGoAdd() {
    page.querySelectorAll("[data-goadd]").forEach((b) => b.onclick = () => {
      st.addEq = { visitId: b.dataset.goadd, mode: "saved", data: null };
      closeSheet(); render();   // keep the current page underneath, so Back and Save return to it
    });
  }

  function bindPage(visits) {
    page.querySelectorAll("[data-quote]").forEach((b) => b.onclick = () => openQuote(b.dataset.quote));
    page.querySelectorAll("[data-vjobs]").forEach((b) => b.onclick = () => { st.vjobs = { visitId: b.dataset.vjobs, edit: null }; render(); });
    page.querySelectorAll("[data-uedit]").forEach((b) => b.onclick = () => { const [vi, ji] = b.dataset.uedit.split(":"); st.uedit = { visitId: vi, jobId: ji }; render(); });
    page.querySelectorAll("[data-newjob]").forEach((nj) => nj.onclick = () => { st.newJob = { data: null, client: nj.dataset.newjob || "", picks: [] }; render(); });
    // Job card → job detail
    page.querySelectorAll("[data-job]").forEach((b) => b.onclick = () => openJobCard(b));
    // Back from job detail → always return to jobs list
    const backJob = page.querySelector("[data-back-job]");
    if (backJob) backJob.onclick = async () => { st.jobId = null; st.formVisit = null; st.tab = "jobs"; render(); };
    const jmore = page.querySelector("[data-jmore]");
    if (jmore) jmore.onclick = () => openJobMenu(jmore);
    // Start job: records the start time (sent to the website when online)
    page.querySelectorAll("[data-markdone]").forEach((b) => b.onclick = () => withBusy(b, "Saving…", () => markUnitDone(b.dataset.markdone, true)));
    page.querySelectorAll("[data-reopen]").forEach((b) => b.onclick = () => markUnitDone(b.dataset.reopen, false));
    page.querySelectorAll("[data-jtab]").forEach((b) => b.onclick = () => { const top = page.scrollTop; const k = b.dataset.jtab; st.jdInfo = k === "info"; st.eqFilter = k === "pending" ? "pending" : "all"; render().then(() => { page.scrollTop = top; }); });
    page.querySelectorAll("[data-jhist]").forEach((b) => b.onclick = () => { st.histClient = b.dataset.jhist; st.histSub = null; st.histQ = ""; st.histView = "equipment"; st.histFrom = st.histTo = ""; st.histOpen = null; st.histShut = []; st.histScroll = 0; st.tab = "history"; st.jobId = null; render(); });
    page.querySelectorAll("[data-closeout-left]").forEach((b) => b.onclick = () => toast(`Mark the ${b.dataset.closeoutLeft} remaining unit${b.dataset.closeoutLeft === "1" ? "" : "s"} done first.`));
    page.querySelectorAll("[data-jfilter]").forEach((b) => b.onclick = () => { const top = page.scrollTop; st.eqFilter = b.dataset.jfilter; render().then(() => { page.scrollTop = top; }); });
    wireGoAdd();
    // Submit for review
    page.querySelectorAll("[data-submitjob]").forEach((b) => b.onclick = () => withBusy(b, "Submitting…", () => submitForReview(b.dataset.submitjob)));
    // Equipment row in job detail / history → checklist entry or unit history
    page.querySelectorAll("[data-vunit]").forEach((b) => b.onclick = () => {
      const [vi, ji] = b.dataset.vunit.split(":");
      const pj = (lastVisits.find((q) => q.visit.id === vi) || { jobs: [] }).jobs.find((q) => q.id === ji);
      if (pj && pj._unitPending) { toast("This unit is waiting to be sent. Its readings open once it has synced."); return; }
      if (st.tab === "units" && b.dataset.equipId) {
        st.unitsScrollTop = page.scrollTop;
        st.equip = { id: b.dataset.equipId, name: b.dataset.equipName, serial: b.dataset.equipSerial, sub: b.dataset.equipSub };
        st.histSection = null;
      } else {
        st.formVisit = vi; st.formJob = ji; st.rdStep = 0; st.rdStage = "before"; if (typeof pdfUndo === "function") pdfUndo(); st.fdDirty = false; st.fdSaved = false;
        st.jobId = vi;
      }
      render();
    });
    // Site switcher (units tab)
    page.querySelectorAll("[data-site]").forEach((b) => b.onclick = () => {
      st.site = Number(b.dataset.site);
      st.unitsScrollTop = 0;
      render();
    });
    // History tab: unit row -> bottom sheet with its visits
    // Job filter buttons
    bindJobs();
    // Review queue card → review detail
    page.querySelectorAll("[data-review]").forEach((b) => b.onclick = () => { st.reviewId = b.dataset.review; render(); });
    // Back from review detail → always return to review queue
    const backReview = page.querySelector("[data-back-review]");
    if (backReview) backReview.onclick = () => { st.reviewId = null; st.tab = "review"; render(); };
    // Approve / return
    page.querySelectorAll("[data-approve-job]").forEach((b) => b.onclick = () => withBusy(b, "Approving…", () => approveJob(b.dataset.approveJob)));
    page.querySelectorAll("[data-return-job]").forEach((b) => b.onclick = () => {
      const notes = document.getElementById("rv-notes")?.value?.trim() || "";
      return withBusy(b, "Returning…", () => returnJob(b.dataset.returnJob, notes));
    });
    page.querySelectorAll("[data-tool]").forEach((b) => b.onclick = () => pickJob(b.dataset.tool));
    page.querySelectorAll("[data-newconcern]").forEach((b) => b.onclick = () => { st.concern = { data: null, client: "" }; render(); });
    const pwOpen = document.getElementById("set-pw-open");
    if (pwOpen) pwOpen.onclick = () => { const box = document.getElementById("set-pw-box"); box.hidden = !box.hidden; pwOpen.setAttribute("aria-expanded", String(!box.hidden)); if (!box.hidden) { document.getElementById("set-pw").focus(); box.scrollIntoView({ block: "center" }); } };
    const auto = document.getElementById("set-auto");
    if (auto) auto.onchange = async () => { st.auto = auto.checked; await kvSet("autoSync", st.auto); air.setAuto(st.auto); toast(st.auto ? "Automatic sync is on." : "Automatic sync is off. Tap Sync to send changes."); render(); };
    const pwGo = document.getElementById("set-pw-go");
    if (pwGo) pwGo.onclick = () => withBusy(pwGo, "Updating…", async () => {
      const pw = document.getElementById("set-pw").value, m = document.getElementById("set-msg");
      if (!navigator.onLine) { m.style.color = "#b42318"; m.textContent = "Connect to the internet to change your password."; return; }
      if (pw.length < 8) { m.style.color = "#b42318"; m.textContent = "Use at least 8 characters."; return; }
      const r = await sb.auth.updateUser({ password: pw });
      m.style.color = r.error ? "#b42318" : "#1a7f4b"; m.textContent = r.error ? r.error.message : "Password updated."; if (!r.error) document.getElementById("set-pw").value = "";
    });
    // Sync panel: sync now, and decide on changes that clashed with the website
    const syncBtn = document.getElementById("sync-now");
    if (syncBtn) syncBtn.onclick = () => syncNow();
    page.querySelectorAll("[data-resolve]").forEach((b) => b.onclick = async () => { await air.resolve(b.dataset.resolve, b.dataset.choice); await air.sync("resolve"); render(); });
    // Logout
    const logoutBtn = document.getElementById("logout-btn");
    if (logoutBtn) logoutBtn.onclick = async () => {
      if (!confirm("Sign out?")) return;
      if (navigator.onLine) await air.sync("signout");
      const s = air.status();
      if ((s.pending || s.conflicts) && !confirm(`${s.pending + s.conflicts} change${s.pending + s.conflicts > 1 ? "s have" : " has"} not reached the website. Signing out will delete ${s.pending + s.conflicts > 1 ? "them" : "it"} from this phone. Sign out anyway?`)) return;
      showSplash();
      await signOutHere();
      await air.reset();
      ntStop(); st.user = null; st.tab = "jobs"; st.jobId = null; st.reviewId = null; st.formVisit = null; st.formJob = null; st.histClient = null; st.histSub = null; st.histQ = ""; st.histReport = null; st.histView = "equipment"; st.histFrom = st.histTo = ""; st.histOpen = null; st.histShut = []; st.histScroll = 0; st.histFetched = false; st.ad = null;
      nav.innerHTML = "";
      loginView();
    };
  }

  // Too many wrong passwords in a row: wait before the next try (the server also rate-limits). Survives a refresh.
  const LOGIN_LOCK_KEY = "al-login-lock";
  function loginLockLeft() { try { const v = JSON.parse(localStorage.getItem(LOGIN_LOCK_KEY) || "{}"); return Math.max(0, Math.ceil(((v.until || 0) - Date.now()) / 1000)); } catch (e) { return 0; } }
  function loginFailed() { try { const v = JSON.parse(localStorage.getItem(LOGIN_LOCK_KEY) || "{}"); const n = (v.n || 0) + 1; localStorage.setItem(LOGIN_LOCK_KEY, JSON.stringify({ n, until: n >= 5 ? Date.now() + Math.min(900, 30 * 2 ** (n - 5)) * 1000 : 0 })); } catch (e) { /* ignore */ } }
  function loginOk() { try { localStorage.removeItem(LOGIN_LOCK_KEY); } catch (e) { /* ignore */ } }
  // ---------- sign in ----------
  function loginView() {
    nav.hidden = true; saveBar.hidden = true;
    // Coming from the launch splash: the splash's own logo flies into the page and stays as its logo.
    const splash = document.getElementById("boot-splash");
    const shared = !!splash && !splash.dataset.leaving && !splash.classList.contains("gone") && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!shared) hideSplash();
    page.innerHTML = `<div class="pl-page"><svg class="pl-waves" viewBox="0 0 1200 800" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0h360C250 60 150 130 0 330z"/><path d="M1200 800V500C1090 560 960 700 880 800z"/></svg><div class="pl-logo${shared ? " pl-slot" : ""}" role="img" aria-label="AirLogic Aircon Services">${shared ? "" : '<img class="pl-l pl-l-arc" src="logo-dark-arc.png" alt=""><img class="pl-l pl-l-needle" src="logo-needle.png" alt=""><img class="pl-l pl-l-word" src="logo-dark-word.png" alt="">'}</div><i class="pl-line"></i><div class="pl-form"><label class="pl-lab" for="em"><svg class="pl-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>Email</label><input class="pl-in" id="em" type="email" placeholder="Enter your email" autocomplete="username" enterkeyhint="next"><label class="pl-lab" for="pw"><svg class="pl-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><circle cx="12" cy="15.5" r="1.2"/></svg>Password</label><div class="pl-pw"><input class="pl-in" id="pw" type="password" placeholder="Enter your password" autocomplete="current-password" enterkeyhint="go"><button class="pl-eye" type="button" aria-label="Show password" aria-pressed="false"><svg class="pl-ic on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><svg class="pl-ic off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.6A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.1 3.9M6.6 6.7C3.9 8.4 2 12 2 12s3.6 6.5 10 6.5c1.5 0 2.9-.4 4.1-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button></div><button class="pl-go" id="go" type="button"><svg class="pl-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M4 12h11M11 8l4 4-4 4"/></svg>Sign In</button><div class="pl-err" id="lm" role="alert"></div></div></div>`;
    // keep the active field above the keyboard
    page.querySelectorAll(".pl-in").forEach((i) => i.addEventListener("focus", () => setTimeout(() => i.scrollIntoView({ block: "center", behavior: "smooth" }), 320)));
    const eye = page.querySelector(".pl-eye");
    eye.onclick = () => { const p = document.getElementById("pw"), show = p.type === "password"; p.type = show ? "text" : "password"; eye.setAttribute("aria-pressed", String(show)); eye.setAttribute("aria-label", show ? "Hide password" : "Show password"); };
    document.getElementById("go").onclick = async () => {
      const wait = loginLockLeft();
      if (wait) { document.getElementById("lm").textContent = `Too many tries. Please wait ${wait} seconds and try again.`; return; }
      const { error } = await withBusy(document.getElementById("go"), "Signing in…", () =>
        sb.auth.signInWithPassword({ email: document.getElementById("em").value.trim(), password: document.getElementById("pw").value })
      );
      if (error) { loginFailed(); document.getElementById("lm").textContent = error.message; return; }
      loginOk();
      page.querySelector(".pl-page")?.classList.add("leaving");
      showSplash();
      start();
    };
    if (shared) logoToLogin(splash);
  }

  // Shared-element transition: the splash logo (the same element, not a copy) moves to the login page, turns green as the
  // dark background fades away, and is then handed over to the page as its logo.
  function logoToLogin(s) {
    s.dataset.leaving = "1";                       // hideSplash() leaves it alone from now on
    const pg = page.querySelector(".pl-page"), slot = page.querySelector(".pl-logo"), stage = s.querySelector(".boot-stage");
    const plain = () => {                          // fallback: just show the normal page
      if (slot && !slot.children.length) slot.innerHTML = '<img class="pl-l pl-l-arc" src="logo-dark-arc.png" alt=""><img class="pl-l pl-l-needle" src="logo-needle.png" alt=""><img class="pl-l pl-l-word" src="logo-dark-word.png" alt="">';
      pg.classList.remove("pl-t"); s.remove();
    };
    if (!pg || !slot || !stage || !stage.animate) { plain(); return; }
    pg.classList.add("pl-t");
    ["logo-dark-arc.png", "logo-dark-word.png"].forEach((u) => { new Image().src = u; });
    const MS = 700, EASE = "cubic-bezier(.65, 0, .35, 1)";
    const run = () => {
      try {
        const o = s.getBoundingClientRect(), sr = stage.getBoundingClientRect(), tr = slot.getBoundingClientRect();
        // keep the version and loading bar where they are while the logo leaves the flow
        const ph = document.createElement("div"); ph.style.cssText = `width:${sr.width}px;height:${sr.height}px;flex:none`;
        s.insertBefore(ph, stage);
        // freeze the logo exactly as it looks now (its intro has finished)
        stage.querySelectorAll(".boot-ripple").forEach((r) => r.remove());
        const arc = stage.querySelector(".bl-arc"), nd = stage.querySelector(".bl-needle"), wd = stage.querySelector(".bl-word");
        arc.style.animation = "none"; arc.style.setProperty("--boot-sweep", "190deg");
        nd.style.animation = "none"; nd.style.opacity = "1"; nd.style.transform = "none";
        wd.style.animation = "none"; wd.style.opacity = "1"; wd.style.clipPath = "none"; wd.style.transform = "none";
        stage.style.cssText = `position:absolute;left:${sr.left - o.left}px;top:${sr.top - o.top}px;width:${sr.width}px;height:${sr.height}px;margin:0;z-index:2;transform-origin:0 0`;
        // green copies of the arc and the wordmark, cross-faded over the white ones
        const dk = (src, before) => { const i = document.createElement("img"); i.className = "bl"; i.alt = ""; i.src = src; i.style.opacity = "0"; stage.insertBefore(i, before); return i; };
        const arcD = dk("logo-dark-arc.png", nd), wordD = dk("logo-dark-word.png", null);
        const fade = (el, from, to) => el.animate([{ opacity: from }, { opacity: to }], { duration: 520, delay: 120, easing: "ease-in-out", fill: "forwards" });
        const fx = [fade(arc, 1, 0), fade(wd, 1, 0), fade(arcD, 0, 1), fade(wordD, 0, 1)];
        const move = stage.animate([{ transform: "none" }, { transform: `translate(${tr.left - sr.left}px, ${tr.top - sr.top}px) scale(${tr.width / sr.width})` }], { duration: MS, easing: EASE, fill: "forwards" });
        s.animate([{ backgroundColor: getComputedStyle(s).backgroundColor }, { backgroundColor: "rgba(0, 0, 0, 0)" }], { duration: MS, easing: EASE, fill: "forwards" });
        s.querySelectorAll(".boot-name, .boot-bar").forEach((e) => e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "ease-in-out", fill: "forwards" }));
        pg.classList.add("pl-run");
        move.finished.then(() => {
          fx.forEach((a) => a.cancel()); move.cancel();
          arc.remove(); wd.remove(); arcD.style.opacity = "1"; wordD.style.opacity = "1";
          stage.style.cssText = "width:100%;height:100%";   // same box as the slot, so nothing moves at the hand-over
          slot.appendChild(stage);
          s.remove();
          setTimeout(() => { pg.classList.remove("pl-t", "pl-run"); pg.classList.add("pl-done"); }, 900);
        }).catch(plain);
      } catch (e) { plain(); }
    };
    setTimeout(run, Math.max(0, SPLASH_MIN - (performance.now() - splashT0)));
  }

  // The Sync button: send what's waiting, bring in what changed on the website.
  async function syncNow() {
    if (!navigator.onLine) { toast("You're offline. Changes stay on this phone and send when you reconnect."); showStatus(); return; }
    await withBusy(document.getElementById("dl"), "Syncing…", async () => { await air.sync("manual"); try { await downloadRegistry(); } catch (e) { /* History keeps its saved copy */ } });
    const s = air.status();
    toast(s.code === "synced" ? "Synced with the website." : s.code === "failed" ? "Sync failed. " + (s.detail || "") : "Not fully synced. " + (s.detail || ""));
    render();
  }

  let started = false;
  // Read the saved sign-in. If the server cannot be reached right now, do NOT treat that as signed out: keep working
  // from what is on the phone and let the app renew the sign-in by itself when the connection is back.
  async function sessionKept() {
    for (let i = 0; i < 3; i++) {
      let r; try { r = await sb.auth.getSession(); } catch (e) { r = { data: { session: null }, error: e }; }
      const e = r.error;
      if (r.data.session || !e || !/fetch|network|timeout|retryable|load failed/i.test((e.name || "") + " " + (e.message || ""))) return { session: r.data.session, soft: false };
      await new Promise((res) => setTimeout(res, 800 * (i + 1)));
    }
    return { session: null, soft: true };
  }
  async function start() {
    page.innerHTML = skeletonHTML;
    setTimeout(hideSplash, 8000);
    const got = await sessionKept();
    const session = got.session;
    if (!started) { started = true; await migrateLegacy(); await air.init(); }
    const hasData = ((await kvGet("server")) || { visits: [] }).visits.length > 0;
    if (!session && navigator.onLine && !got.soft) return loginView();
    if (!session && !hasData) {
      page.innerHTML = `<div class="notice">Connect to the internet once and sign in to download the visits. After that the app works offline.</div>`;
      return;
    }
    st.user = (session ? await loadProfile() : null) || (await kvGet("profile"));
    // One account's data per phone: a different account never sees (or sends) another's changes.
    const owner = await kvGet("owner");
    if (st.user && owner && owner !== st.user.id) {
      const s = air.status();
      if ((s.pending || s.conflicts) && !confirm("Another account has changes on this phone that were never sent. Delete them and continue?")) { await signOutHere(); st.user = null; return loginView(); }
      await air.reset(); await kvSet("profile", st.user);
    }
    if (st.user) await kvSet("owner", st.user.id);
    st.auto = (await kvGet("autoSync")) !== false; air.setAuto(st.auto);
    buildNav();
    showStatus();
    render();
    ntStart();
    if (navigator.onLine && session) {
      air.sync("start").then(() => downloadRegistry()).catch(() => {}).then(() => { showStatus(); softRender(); });
    }
  }

  document.getElementById("dl").onclick = syncNow;
  syncEl.onclick = () => { st.tab = "more"; st.histReport = null; st.jobId = null; st.reviewId = null; st.formVisit = null; st.formJob = null; st.equip = null; closeSheet(); if (st.user) { buildNav(); render(); } };
  // Keep the phone current while it's open: look for website changes every 30 seconds.
  setInterval(() => { if (st.user && document.visibilityState === "visible" && navigator.onLine) air.sync("poll").catch(() => {}); }, 30000);
  

  // ---------- notifications: bell, counter, panel, real-time ----------
  // Rows come from the notifications table (made by database triggers from real changes). Each person sees only their own.
  const NT_IC = {
    job: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11h6M9 15h4"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>',
    no: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    quote: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/></svg>',
    at: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  };
  const NT_KIND = {
    job_assigned: ["job", "info", "New job"], job_updated: ["edit", "warn", "Job updated"], job_reassigned: ["swap", "warn", "Reassigned"], job_cancelled: ["no", "bad", "Cancelled"],
    job_approved: ["ok", "ok", "Approved"], job_revision: ["back", "warn", "Revision needed"], quote_approved: ["quote", "ok", "Quotation approved"], quote_rejected: ["quote", "bad", "Quotation returned"], mention: ["at", "info", "Mention"],
  };
  const nt = { list: [], open: false, chan: null, uid: null, fresh: new Set(), seen: new Set(), wide: true };
  const bellEl = document.getElementById("nbell"), badgeEl = document.getElementById("nbadge");
  const ntAgo = (iso) => {
    const t = new Date(iso).getTime(); if (!t) return ""; const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return "Just now"; if (m < 60) return m + " min ago"; const h = Math.round(m / 60); if (h < 24) return h + " hr ago";
    const d = Math.round(h / 24); if (d < 7) return d + (d === 1 ? " day ago" : " days ago");
    return new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric" });
  };
  const ntUnread = () => nt.list.filter((n) => !n.read_at).length;
  function ntBadge(pop) {
    const n = ntUnread();
    badgeEl.hidden = !n; badgeEl.textContent = n > 99 ? "99+" : String(n);
    bellEl.setAttribute("aria-label", n ? `Notifications, ${n} unread` : "Notifications");
    if (n && pop) { badgeEl.classList.remove("pop"); void badgeEl.offsetWidth; badgeEl.classList.add("pop"); }
  }
  const ntRing = () => { bellEl.classList.remove("ring"); void bellEl.offsetWidth; bellEl.classList.add("ring"); };
  const ntSave = () => { if (nt.uid) kvSet("notes:" + nt.uid, nt.list.slice(0, 60)).catch(() => {}); };
  async function ntQueueGet() { return (await kvGet("noteReadQ")) || []; }
  async function ntFlush() {
    if (!navigator.onLine || !nt.uid) return;
    const q = await ntQueueGet(); if (!q.length) return;
    const { error } = await sb.from("notifications").update({ read_at: new Date().toISOString() }).in("id", q).eq("recipient_id", nt.uid);
    if (!error) await kvSet("noteReadQ", []);
  }
  async function ntLoad() {
    if (!nt.uid) return;
    const cached = (await kvGet("notes:" + nt.uid)) || [];
    if (!nt.list.length) nt.list = cached;
    if (navigator.onLine) {
      await ntFlush();
      const base = "id,kind,title,body,read_at,created_at";
      let r = await sb.from("notifications").select(base + ",visit_id,quotation_id").eq("recipient_id", nt.uid).order("created_at", { ascending: false }).limit(60);
      if (r.error) r = await sb.from("notifications").select(base).eq("recipient_id", nt.uid).order("created_at", { ascending: false }).limit(60);   // before migration 051 the link columns do not exist
      if (!r.error) { const q = new Set(await ntQueueGet()); nt.list = (r.data || []).map((n) => (q.has(n.id) && !n.read_at ? { ...n, read_at: new Date().toISOString() } : n)); ntSave(); }
    }
    nt.list.forEach((n) => nt.seen.add(n.id));
    ntBadge(false); if (nt.open) ntPaint();
  }
  async function ntMarkRead(ids) {
    const now = new Date().toISOString(), todo = nt.list.filter((n) => ids.includes(n.id) && !n.read_at);
    if (!todo.length) return;
    todo.forEach((n) => { n.read_at = now; }); ntSave(); ntBadge(false);
    try {
      if (!navigator.onLine) throw new Error("offline");
      const { error } = await sb.from("notifications").update({ read_at: now }).in("id", todo.map((n) => n.id)).eq("recipient_id", nt.uid);
      if (error) throw error;
    } catch (e) { await kvSet("noteReadQ", [...new Set([...(await ntQueueGet()), ...todo.map((n) => n.id)])]); }   // sent when the phone is online again
  }
  function ntItemHtml(n) {
    const k = NT_KIND[n.kind] || ["bell", "info", "Notification"];
    return `<div class="nt-item ${n.read_at ? "" : "unread"} ${nt.fresh.has(n.id) ? "fresh" : ""}" role="button" tabindex="0" data-nt="${esc(n.id)}">
      <span class="nt-ico ${k[1]}">${NT_IC[k[0]]}</span>
      <span class="nt-tx"><b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ""}<time datetime="${esc(n.created_at)}">${esc(ntAgo(n.created_at))}</time>${n.read_at ? "" : `<button type="button" class="nt-mark" data-nt-read="${esc(n.id)}">Mark as read</button>`}</span>
      ${n.read_at ? "" : `<i class="nt-dot" aria-label="Unread"></i>`}</div>`;
  }
  function ntPaint() {
    const box = document.getElementById("nt-list"); if (!box) return;
    const u = ntUnread();
    box.innerHTML = nt.list.length ? nt.list.map(ntItemHtml).join("") : `<div class="nt-empty"><b>You're all caught up</b>New jobs, approvals and mentions will show up here.</div>`;
    const sub = document.getElementById("nt-sub"), all = document.getElementById("nt-all");
    if (sub) sub.textContent = u ? `${u} unread` : "No unread notifications";
    if (all) all.disabled = !u;
    box.querySelectorAll("[data-nt-read]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); ntMarkRead([b.dataset.ntRead]).then(ntPaint); });
    box.querySelectorAll("[data-nt]").forEach((b) => { b.onclick = () => ntGo(b.dataset.nt); b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ntGo(b.dataset.nt); } }; });
    nt.fresh.clear();
  }
  function ntClose() {
    if (!nt.open) return; nt.open = false;
    const back = document.getElementById("nt-back"), sh = document.getElementById("nt-sheet");
    if (back) back.classList.add("out"); if (sh) sh.classList.add("out");
    setTimeout(() => { back && back.remove(); sh && sh.remove(); }, 190);
  }
  function ntOpen() {
    if (nt.open) { ntClose(); return; }
    nt.open = true; const app = document.querySelector(".app");
    const back = document.createElement("div"); back.className = "nt-back"; back.id = "nt-back"; back.onclick = ntClose;
    const sh = document.createElement("section"); sh.className = "nt-sheet"; sh.id = "nt-sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-label", "Notifications");
    sh.innerHTML = `<div class="nt-hd"><div><h2>Notifications</h2><small id="nt-sub"></small></div><button type="button" class="nt-all" id="nt-all">Mark all as read</button><button type="button" class="nt-x" id="nt-x" aria-label="Close">×</button></div><div class="nt-list" id="nt-list"></div>`;
    app.appendChild(back); app.appendChild(sh);
    document.getElementById("nt-x").onclick = ntClose;
    document.getElementById("nt-all").onclick = async () => { await ntMarkRead(nt.list.filter((n) => !n.read_at).map((n) => n.id)); ntPaint(); };
    ntPaint(); ntLoad();   // show what the phone has, then refresh
  }
  // Open the job or quotation the notification is about.
  async function ntGo(id) {
    const n = nt.list.find((x) => x.id === id); if (!n) return;
    ntMarkRead([n.id]);
    let vid = n.visit_id;
    if (!vid) { const m = /\b(SV-[\w-]+)/i.exec(n.title || ""); const hit = m && lastVisits.find((v) => String(v.visit.reference || "").toLowerCase() === m[1].toLowerCase()); if (hit) vid = hit.visit.id; }
    if (!vid) { ntClose(); toast("This notification has nothing to open."); return; }
    const has = () => lastVisits.some((v) => v.visit.id === vid);
    if (!has()) { toast("Getting this job…"); try { await air.sync("manual"); lastVisits = await cachedVisits(); } catch (e) { /* offline */ } }
    if (!has()) { ntClose(); toast("This job is not on the phone yet. It will appear after the next sync."); return; }
    ntClose();
    Object.assign(st, { tab: "jobs", histReport: null, reviewId: null, formVisit: null, formJob: null, equip: null, concern: null, newJob: null, vjobs: null, uedit: null, addEq: null, quote: null, jobId: vid, eqFilter: "all", jdInfo: false });
    buildNav(); await render();
    if (n.kind === "quote_approved" || n.kind === "quote_rejected") openQuote(vid);
  }
  function ntBanner(n) {
    const k = NT_KIND[n.kind] || ["bell", "info", ""];
    document.querySelectorAll(".nt-banner").forEach((e) => e.remove());
    const b = document.createElement("button"); b.type = "button"; b.className = "nt-banner";
    b.innerHTML = `<span class="nt-ico ${k[1]}">${NT_IC[k[0]]}</span><span class="nt-tx"><b>${esc(n.title)}</b><span>${esc(n.body || "")}</span></span>`;
    b.onclick = () => { b.remove(); ntGo(n.id); };
    document.querySelector(".app").appendChild(b); setTimeout(() => b.remove(), 4300);
  }
  // A new row arrived (instantly over the live connection, or found by the 30-second check).
  function ntIncoming(row, announce) {
    if (!row || nt.list.some((n) => n.id === row.id)) return;
    nt.list.unshift(row); nt.list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    nt.fresh.add(row.id); ntSave(); ntBadge(true);
    if (announce) { ntRing(); if (!nt.open) ntBanner(row); if (navigator.vibrate) try { navigator.vibrate(30); } catch (e) { /* not supported */ } }
    if (nt.open) ntPaint();
    if (announce && navigator.onLine) air.sync("poll").catch(() => {});   // the job itself changed: fetch it so tapping opens the latest
  }
  function ntSubscribe() {
    ntStop(true);
    nt.chan = sb.channel("notes-" + nt.uid)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: "recipient_id=eq." + nt.uid }, (p) => ntIncoming(p.new, true))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: "recipient_id=eq." + nt.uid }, (p) => {   // read on another device
        const n = nt.list.find((x) => x.id === p.new.id); if (n && p.new.read_at && !n.read_at) { n.read_at = p.new.read_at; ntSave(); ntBadge(false); if (nt.open) ntPaint(); } })
      .subscribe();
  }
  function ntStop(keepUser) { if (nt.chan) { try { sb.removeChannel(nt.chan); } catch (e) { /* already closed */ } nt.chan = null; } if (!keepUser) { nt.uid = null; nt.list = []; nt.open = false; bellEl.hidden = true; badgeEl.hidden = true; document.getElementById("nt-back")?.remove(); document.getElementById("nt-sheet")?.remove(); } }
  async function ntStart() {
    if (!st.user) return;
    if (nt.uid !== st.user.id) { ntStop(); nt.uid = st.user.id; }
    bellEl.hidden = false; bellEl.onclick = ntOpen;
    await ntLoad();
    if (navigator.onLine) ntSubscribe();
  }
  window.addEventListener("online", () => { if (st.user) { ntLoad().then(() => { if (!nt.chan) ntSubscribe(); }); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ntClose(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && st.user && navigator.onLine) ntLoad(); });
  setInterval(() => { if (st.user && document.visibilityState === "visible" && navigator.onLine) ntLoad().then(() => { if (!nt.chan) ntSubscribe(); }); }, 30000);   // safety net if the live connection drops


  start();
})();
