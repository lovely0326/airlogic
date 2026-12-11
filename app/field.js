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
      .select("id,reference,visit_date,state,sublocation,technician_name,assigned_to,review_notes,clients(name)")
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
    // Every active unit with its client and room, for the History tab (works offline once downloaded).
    const reg = await sb.from("equipment").select("id,name,model,serial_number,install_year,client_id,clients(name),sublocations(name)").eq("active", true).order("name").limit(3000);
    if (!reg.error) await kvSet("registry", reg.data || []);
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

  let st = {
    tab: "jobs",
    visit: null, unit: null, equip: null,
    histSection: null, site: 0, unitsScrollTop: 0,
    user: null,       // { id, email, role, name }
    jobFilter: "today",
    job: null,        // visits[] index shown in job detail
    reviewId: null,   // visits[] index shown in review detail
  };

  // ---------- auth / profile ----------
  async function loadProfile() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const { data: profile } = await sb.from("profiles").select("*").eq("id", session.user.id).single();
    return {
      id: session.user.id,
      email: session.user.email,
      role: profile?.role || "tech",
      name: profile?.full_name || session.user.email.split("@")[0],
    };
  }

  // ---------- date / status helpers ----------
  function isToday(dateStr) {
    return new Date(dateStr).toDateString() === new Date().toDateString();
  }
  function isUpcoming(dateStr) {
    const eod = new Date(); eod.setHours(23, 59, 59, 999);
    return new Date(dateStr) > eod;
  }
  function fmtDate(dateStr) {
    if (!dateStr) return "—";
    return new Date(dateStr).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function statusBadge(state) {
    const map = {
      open: { cls: "s-open", label: "Open" },
      in_progress: { cls: "s-wip", label: "In Progress" },
      review: { cls: "s-review", label: "In Review" },
      approved: { cls: "s-done", label: "Approved" },
      closed: { cls: "s-done", label: "Closed" },
    };
    const s = map[state] || { cls: "s-open", label: state || "Open" };
    return `<span class="job-badge ${esc(s.cls)}">${esc(s.label)}</span>`;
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
    const { data, error } = await sb.from("service_jobs")
      .select("id, tech_notes, work_done, service_visits(state, reference, visit_date, technician_name)")
      .eq("equipment_id", equipmentId)
      .order("visit_date", { foreignTable: "service_visits", ascending: false })
      .limit(100);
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
    const tabs = allSections.map((s) => `<button class="sec-tab ${s === section ? "on" : ""}" data-hist-sec="${esc(s)}">${esc(s)}</button>`).join("");
    return `<div class="sec-tabs">${tabs}</div>
      <div class="hist-wrap"><table class="hist-tbl">
        <thead><tr><th class="hist-field-col">Field &amp; Standard</th>${dateHeaders}</tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table></div>`;
  }

  // ---------- screens ----------
  function jobsView(visits) {
    if (!visits.length) return `<div class="notice">No jobs downloaded yet. Connect to the internet and tap <b>Download</b>.</div>`;
    let filtered;
    if (st.jobFilter === "today") filtered = visits.filter(x => isToday(x.visit.visit_date));
    else if (st.jobFilter === "upcoming") filtered = visits.filter(x => isUpcoming(x.visit.visit_date));
    else filtered = [...visits];
    filtered.sort((a, b) => new Date(a.visit.visit_date) - new Date(b.visit.visit_date));
    const filters = `<div class="job-filters">
      <button class="jf-btn ${st.jobFilter === "today" ? "on" : ""}" data-filter="today">Today</button>
      <button class="jf-btn ${st.jobFilter === "upcoming" ? "on" : ""}" data-filter="upcoming">Upcoming</button>
      <button class="jf-btn ${st.jobFilter === "all" ? "on" : ""}" data-filter="all">All</button>
    </div>`;
    if (!filtered.length) return filters + `<div class="notice" style="margin-top:12px">No jobs for this period.</div>`;
    const cards = filtered.map((x) => {
      const vi = visits.indexOf(x);
      const done = doneCount(x), total = x.jobs.length;
      const returned = x.visit.state === "open" && x.visit.review_notes;
      return `<button class="job-card" data-job="${vi}">
        <div class="job-card-top">
          <div class="job-card-client">${esc(x.visit.clients?.name)}</div>
          ${statusBadge(x.visit.state)}
        </div>
        <div class="job-card-ref">${esc(x.visit.reference)} · ${esc(x.visit.sublocation || "—")}</div>
        <div class="job-card-meta">
          <span>📅 ${esc(fmtDate(x.visit.visit_date))}</span>
          <span class="job-card-prog">${done} of ${total} units done</span>
        </div>
        ${returned ? `<div class="job-card-returned">↩ Returned: ${esc((x.visit.review_notes || "").slice(0, 60))}${(x.visit.review_notes || "").length > 60 ? "…" : ""}</div>` : ""}
      </button>`;
    }).join("");
    return filters + `<div class="job-list">${cards}</div>`;
  }

  function jobDetailView(x, vi) {
    const done = doneCount(x), total = x.jobs.length, pct = total ? Math.round(done / total * 100) : 0;
    const isReturned = x.visit.state === "open" && x.visit.review_notes;
    let actionBtn = "";
    if (x.visit.state === "review") {
      actionBtn = `<div class="jd-status-msg">⏳ Submitted — awaiting review</div>`;
    } else if (x.visit.state === "approved" || x.visit.state === "closed") {
      actionBtn = `<div class="jd-status-msg jd-approved">✅ Approved</div>`;
    } else {
      actionBtn = `<button class="btn teal jd-start-btn" data-startjob="${vi}">${done > 0 ? "▶ Resume Entry" : "▶ Start Job"}</button>`;
    }
    // Group units by exact location (sublocation) so the tech sees Lobby, Gym, etc. separately.
    const locGroups = new Map();
    x.jobs.forEach((j, ji) => {
      const loc = j.equipment?.sublocations?.name || "Unassigned";
      if (!locGroups.has(loc)) locGroups.set(loc, []);
      locGroups.get(loc).push({ j, ji });
    });
    const equipRows = [...locGroups].map(([loc, items]) => {
      const locDone = items.filter(({ j }) => jobDone(j)).length;
      const rows = items.map(({ j, ji }) => {
        const eq = j.equipment;
        const isDone = jobDone(j);
        return `<button class="jd-unit-row ${isDone ? "jd-unit-done" : ""}" data-vunit="${vi}:${ji}"
          data-equip-id="${esc(eq?.id || "")}"
          data-equip-name="${esc(eq?.name || "")}"
          data-equip-serial="${esc(eq?.serial_number || "")}"
          data-equip-sub="${esc(eq?.sublocations?.name || "")}">
          <div>
            <div class="jd-unit-name">${esc(eq?.name)}</div>
            <div class="jd-unit-sub">${esc(eq?.model || "")} · ···${esc(String(eq?.serial_number || "").slice(-4))}</div>
          </div>
          <span class="jd-state ${isDone ? "is-done" : "is-pending"}">${isDone ? "✅ Done" : "○ Pending"}</span>
        </button>`;
      }).join("");
      return `<div class="unit-sub-hd">${esc(loc.toUpperCase())} · ${locDone}/${items.length} done</div>${rows}`;
    }).join("");
    const canSubmit = done === total && total > 0 && x.visit.state !== "review" && x.visit.state !== "approved" && x.visit.state !== "closed";
    return `<button class="back" data-back-job>← Jobs</button>
      <div class="jd-hd">
        <div class="jd-client">${esc(x.visit.clients?.name)}</div>
        <div class="jd-ref">${esc(x.visit.reference)} · ${esc(x.visit.sublocation || "—")}</div>
        <div class="jd-time">📅 ${esc(fmtDate(x.visit.visit_date))}</div>
        <div class="jd-status-row">${statusBadge(x.visit.state)} <span class="jd-progress">${done} of ${total} units done · ${pct}%</span></div>
      </div>
      ${isReturned ? `<div class="jd-review-notes">↩ <b>Reviewer notes:</b><br>${esc(x.visit.review_notes)}</div>` : ""}
      <div class="jd-action">${actionBtn}</div>
      ${total > 0 ? `<div class="jd-units-hd">Equipment (${total})</div><div class="jd-units">${equipRows}</div>` : ""}
      ${canSubmit ? `<div class="jd-submit-row"><button class="btn teal" data-submitjob="${vi}">Submit for Review →</button></div>` : ""}`;
  }

  function reviewView(visits) {
    const inReview = visits.filter(x => x.visit.state === "review");
    if (!inReview.length) return `<div class="notice">No reports waiting for review. ✅</div>`;
    const cards = inReview.map(x => {
      const vi = visits.indexOf(x);
      return `<button class="job-card" data-review="${vi}">
        <div class="job-card-top">
          <div class="job-card-client">${esc(x.visit.clients?.name)}</div>
          <span class="job-badge s-review">In Review</span>
        </div>
        <div class="job-card-ref">${esc(x.visit.reference)} · ${esc(x.visit.sublocation || "—")}</div>
        <div class="job-card-meta">
          <span>🧑‍🔧 ${esc(x.visit.technician_name || "—")}</span>
          <span>${doneCount(x)}/${x.jobs.length} units</span>
        </div>
      </button>`;
    }).join("");
    return `<div class="job-list">${cards}</div>`;
  }

  function reviewDetailView(x, vi) {
    const done = doneCount(x), total = x.jobs.length;
    const unitRows = x.jobs.map(j => `<div class="rv-unit">
      <div class="rv-unit-name">${esc(j.equipment?.name)} <span>${jobDone(j) ? "✅" : "⏳"}</span></div>
      <div class="rv-unit-sub">···${esc(String(j.equipment?.serial_number || "").slice(-4))} · ${esc(j.equipment?.sublocations?.name || "—")}</div>
    </div>`).join("");
    return `<button class="back" data-back-review>← Review Queue</button>
      <div class="jd-hd">
        <div class="jd-client">${esc(x.visit.clients?.name)}</div>
        <div class="jd-ref">${esc(x.visit.reference)} · ${esc(x.visit.sublocation || "—")}</div>
        <div class="jd-time">🧑‍🔧 ${esc(x.visit.technician_name || "—")}</div>
        <div class="jd-status-row">${statusBadge("review")} <span class="jd-progress">${done}/${total} units completed</span></div>
      </div>
      <div class="rv-units">${unitRows}</div>
      <div class="rv-notes-wrap">
        <label class="rv-notes-label">Notes for technician (optional — leave blank to approve)</label>
        <textarea id="rv-notes" class="rv-notes-input" placeholder="e.g. Missing Outdoor OFF readings…"></textarea>
      </div>
      <div class="rv-actions">
        <button class="btn" data-return-job="${esc(x.visit.id)}">↩ Return</button>
        <button class="btn teal" data-approve-job="${esc(x.visit.id)}">✅ Approve</button>
      </div>`;
  }

  function moreView() {
    const roleLabel = { tech: "Technician", senior_tech: "Senior Technician", manager: "Manager" }[st.user?.role] || "Technician";
    return `<div class="card more-card">
      <div class="more-item">
        <div class="more-name">${esc(st.user?.name || "—")}</div>
        <div class="more-role">${esc(roleLabel)}</div>
        <div class="more-email">${esc(st.user?.email || "")}</div>
      </div>
      <button class="btn" id="logout-btn" style="margin:0 16px 16px;width:calc(100% - 32px)">Sign out</button>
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

  // History tab: every unit on the phone, grouped by room, with how many visits it has had. Tap one for its history.
  const PAST = ["review", "approved", "invoiced", "closed"];
  async function fetchUnitVisitCounts(ids) {
    if (!navigator.onLine || !ids.length) return null;
    const { data, error } = await sb.from("service_jobs").select("equipment_id, service_visits(state)").in("equipment_id", ids);
    if (error) return null;
    const counts = {};
    (data || []).forEach((j) => { if (PAST.includes(j.service_visits?.state)) counts[j.equipment_id] = (counts[j.equipment_id] || 0) + 1; });
    ids.forEach((id) => { counts[id] = counts[id] || 0; });
    await kvSet("unitCounts", { ...((await kvGet("unitCounts")) || {}), ...counts });
    return counts;
  }
  const visitsLabel = (n) => (n == null ? "…" : `${n} ${n === 1 ? "visit" : "visits"}`);

  // Units for the History tab: the downloaded registry, or the units on the phone's visits if it has not downloaded yet.
  function historyUnits(visits, registry) {
    if (registry && registry.length) return registry.map((e) => ({ eq: e, client: e.clients?.name || "Unknown client", sub: e.sublocations?.name || "Unassigned" }));
    const seen = new Map();
    visits.forEach((x) => x.jobs.forEach((j) => { const e = j.equipment; if (e?.id && !seen.has(e.id)) seen.set(e.id, { eq: e, client: x.visit.clients?.name || "Unknown client", sub: e.sublocations?.name || "Unassigned" }); }));
    return [...seen.values()];
  }
  function historyView(visits, counts, registry) {
    const units = historyUnits(visits, registry);
    if (!units.length) return `<div class="notice">No units on this phone yet. Connect to the internet and tap <b>Download</b>.</div>`;
    const clients = [...new Set(units.map((u) => u.client))].sort((a, b) => a.localeCompare(b));
    // Clients that have service history come first, so the picker opens on a site that has something to show.
    const withHistory = (c) => units.filter((u) => u.client === c && (counts?.[u.eq.id] || 0) > 0).length;
    clients.sort((a, b) => withHistory(b) - withHistory(a) || a.localeCompare(b));
    const cur = clients.includes(st.histClient) ? st.histClient : clients[0];
    const mine = units.filter((u) => u.client === cur);
    const bySub = new Map();
    mine.forEach((u) => { if (!bySub.has(u.sub)) bySub.set(u.sub, []); bySub.get(u.sub).push(u); });
    const rows = [...bySub].sort((a, b) => a[0].localeCompare(b[0])).map(([sub, list]) =>
      `<div class="unit-sub-hd">${esc(sub.toUpperCase())}</div>` + list.sort((a, b) => String(a.eq.name).localeCompare(String(b.eq.name))).map(({ eq }) =>
        `<button class="unit-row" data-hist-unit="${esc(eq.id)}">
          <div><div class="unit-row-name">${esc(eq.name)}</div><div class="unit-row-meta">···${esc(String(eq.serial_number || "").slice(-4))}</div></div>
          <span class="hist-count" data-cnt="${esc(eq.id)}">${esc(visitsLabel(counts?.[eq.id]))} ↗</span></button>`).join("")).join("");
    return `<div class="site-hd"><div class="site-hd-left"><div class="site-hd-name">${esc(cur)}</div><div class="site-hd-loc">${mine.length} devices</div></div>
      ${clients.length > 1 ? `<select class="hist-pick" data-hist-client aria-label="Choose client">${clients.map((c) => `<option ${c === cur ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}</div>
      <div class="unit-list">${rows}</div>`;
  }

  function closeSheet() { document.getElementById("hist-sheet")?.remove(); }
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
    const nh = nav.hidden ? 0 : nav.offsetHeight;
    wrap.style.bottom = nh + "px";
    const meta = [eq.model, eq.install_year ? `Installed ${eq.install_year}` : "", sub].filter(Boolean).join(" · ");
    wrap.innerHTML = `<div class="sheet-back" data-close-sheet></div><div class="sheet" role="dialog" aria-label="Unit history"><div class="sheet-grip"></div>
      <div class="sheet-hd"><b>${esc(eq.name)} ···${esc(String(eq.serial_number || "").slice(-4))}</b><button class="sheet-x" data-close-sheet aria-label="Close">✕</button></div>
      <div class="sheet-meta">${esc(meta)}</div><div class="sheet-body" id="sheet-body"><div class="notice">Loading history…</div></div></div>`;
    document.querySelector(".app").appendChild(wrap);
    wrap.querySelectorAll("[data-close-sheet]").forEach((b) => b.onclick = closeSheet);
    const body = document.getElementById("sheet-body");
    try {
      const logs = await fetchUnitServiceLog(equipId);
      if (!document.getElementById("hist-sheet")) return;
      if (logs === null) body.innerHTML = `<div class="notice">Service history needs an internet connection.</div>`;
      else if (!logs.length) body.innerHTML = `<div class="notice">No previous service records yet.</div>`;
      else body.innerHTML = logs.map((j) => {
        const d = j.service_visits?.visit_date ? new Date(j.service_visits.visit_date).toLocaleString("en", { month: "short", year: "numeric" }) : "—";
        return `<div class="sheet-row"><span class="sheet-date">${esc(d)}</span><span>${esc(j.work_done || j.tech_notes || "Service visit " + (j.service_visits?.reference || ""))}${j.service_visits?.technician_name ? ` <small class="sheet-tech">· ${esc(j.service_visits.technician_name)}</small>` : ""}</span></div>`;
      }).join("");
    } catch (e) { if (document.getElementById("sheet-body")) document.getElementById("sheet-body").innerHTML = `<div class="notice">Could not load history.</div>`; }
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
  function hideSplash() {
    const s = document.getElementById("boot-splash");
    if (!s || s.classList.contains("gone")) return;
    s.classList.add("gone");
    setTimeout(() => s.remove(), 300);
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
  async function withBusy(el, label, fn) {
    const done = busy(el, label);
    try { return await fn(); } finally { done(); }
  }

  // ---------- actions ----------
  async function submitForReview(visits, vi) {
    const x = visits[vi];
    if (!navigator.onLine) { alert("Connect to internet to submit for review."); return; }
    const { error } = await sb.from("service_visits").update({ state: "review" }).eq("id", x.visit.id);
    if (error) { alert(error.message); return; }
    x.visit.state = "review";
    await kvSet("visits", visits);
    st.job = null;
    render();
  }

  async function approveJob(visitId, visits) {
    if (!navigator.onLine) { alert("Connect to internet to approve."); return; }
    const { error } = await sb.from("service_visits")
      .update({ state: "approved", reviewed_by: st.user?.id, reviewed_at: new Date().toISOString() })
      .eq("id", visitId);
    if (error) { alert(error.message); return; }
    const x = visits.find(v => v.visit.id === visitId);
    if (x) x.visit.state = "approved";
    await kvSet("visits", visits);
    st.reviewId = null;
    render();
  }

  async function returnJob(visitId, notes, visits) {
    if (!navigator.onLine) { alert("Connect to internet to return the report."); return; }
    const { error } = await sb.from("service_visits")
      .update({ state: "open", review_notes: notes || null, reviewed_by: st.user?.id, reviewed_at: new Date().toISOString() })
      .eq("id", visitId);
    if (error) { alert(error.message); return; }
    const x = visits.find(v => v.visit.id === visitId);
    if (x) { x.visit.state = "open"; x.visit.review_notes = notes; }
    await kvSet("visits", visits);
    st.reviewId = null;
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
    if (changed > 0 && x.visit.state === "open" && navigator.onLine) {
      await sb.from("service_visits").update({ state: "in_progress" }).eq("id", x.visit.id);
      x.visit.state = "in_progress";
    }
    await kvSet("visits", visits);
    await sendQueue();
    if (!changed) { msg.style.color = "#6b7587"; msg.textContent = "No changes to save."; return; }
    msg.style.color = "#1a7f4b";
    msg.textContent = navigator.onLine ? "Inspection saved" : "Saved on this phone. It will sync when you're online.";
    await showStatus();
  }

  // ---------- nav ----------
  function setNav() {
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === st.tab));
  }

  function buildNav() {
    const role = st.user?.role || "tech";
    const svgJobs = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11h6M9 15h6"/></svg>`;
    const svgUnits = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
    const svgHistory = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    const svgReview = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>`;
    const svgMore = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>`;
    const all = [
      { id: "jobs", svg: svgJobs, label: "Jobs" },
      { id: "review", svg: svgReview, label: "Review" },
      { id: "units", svg: svgUnits, label: "Units" },
      { id: "history", svg: svgHistory, label: "History" },
      { id: "more", svg: svgMore, label: "More" },
    ];
    // Senior tech: Jobs | Review | Units | History | More
    // Others:      Jobs | Units | History | More
    const tabs = role === "senior_tech"
      ? [all[0], all[1], all[2], all[3], all[4]]
      : [all[0], all[2], all[3], all[4]];
    nav.innerHTML = tabs.map(t => `<button data-tab="${t.id}">${t.svg}${esc(t.label)}</button>`).join("");
    nav.querySelectorAll("button").forEach((b) => b.onclick = () => {
      st.tab = b.dataset.tab;
      st.unit = null; st.job = null; st.reviewId = null; st.visit = null;
      closeSheet(); render();
    });
  }

  // ---------- render ----------
  async function render() {
    const visits = await cachedVisits();
    hideSplash();
    setNav();
    saveBar.hidden = true;
    nav.hidden = false;

    // Unit form (highest priority — hides nav)
    if (st.visit != null && st.unit != null && visits[st.visit] && visits[st.visit].jobs[st.unit]) {
      nav.hidden = true; saveBar.hidden = false;
      page.innerHTML = unitForm(visits);
      saveBar.innerHTML = `<button class="btn" data-cancel>Cancel</button><button class="btn teal" id="save">Save</button>`;
      saveBar.querySelector("[data-cancel]").onclick = () => { st.unit = null; st.visit = null; render(); };
      document.getElementById("save").onclick = () => withBusy(document.getElementById("save"), "Saving…", () => saveUnit(visits));
      page.querySelector("[data-back-unit]").onclick = () => { st.unit = null; st.visit = null; render(); };
      return;
    }

    // Unit history (units tab + equip selected)
    if (st.tab === "units" && st.equip?.id) {
      const eq = st.equip;
      page.innerHTML = `<div class="unit-detail-hd">
        <button class="back" data-back-equip>← Units</button>
        <span class="unit-detail-id">${esc(eq.name)} ···${esc(String(eq.serial || "").slice(-4))}</span>
      </div>
      <div id="svc-log"><div class="notice">Loading service history…</div></div>
      <div id="hist-content"><div class="notice">Loading readings…</div></div>`;
      page.querySelector("[data-back-equip]").onclick = async () => {
        st.equip = null; st.histSection = null;
        await render();
        page.scrollTop = st.unitsScrollTop || 0;
      };
      fetchUnitServiceLog(eq.id)
        .then((logs) => { const el = document.getElementById("svc-log"); if (el) el.innerHTML = renderServiceLog(logs); })
        .catch(() => { const el = document.getElementById("svc-log"); if (el) el.innerHTML = `<div class="notice">Could not load service history.</div>`; });
      fetchUnitHistory(eq.id).then((histJobs) => {
        const content = document.getElementById("hist-content");
        if (!content) return;
        function renderAndBind(section) {
          content.innerHTML = renderHistoryTable(histJobs, section);
          content.querySelectorAll("[data-hist-sec]").forEach((b) => b.onclick = () => {
            st.histSection = b.dataset.histSec;
            renderAndBind(st.histSection);
          });
        }
        renderAndBind(st.histSection);
      }).catch(() => { const c = document.getElementById("hist-content"); if (c) c.innerHTML = `<div class="notice">Could not load readings.</div>`; });
      return;
    }

    // Review detail (senior tech)
    if (st.reviewId != null && visits[st.reviewId]) {
      page.innerHTML = reviewDetailView(visits[st.reviewId], st.reviewId);
      bindPage(visits);
      return;
    }

    // Job detail
    if (st.job != null && visits[st.job]) {
      page.innerHTML = jobDetailView(visits[st.job], st.job);
      bindPage(visits);
      return;
    }

    // Tab routing
    if (st.tab === "review") page.innerHTML = reviewView(visits);
    else if (st.tab === "units") page.innerHTML = unitsView(visits);
    else if (st.tab === "history") {
      const cached = (await kvGet("unitCounts")) || {}, registry = (await kvGet("registry")) || [];
      page.innerHTML = historyView(visits, cached, registry);
      const ids = [...new Set(historyUnits(visits, registry).map((u) => u.eq.id))];
      fetchUnitVisitCounts(ids).then((c) => {
        if (!c || st.tab !== "history" || st.unit != null) return;
        if (st.histClient == null) { page.innerHTML = historyView(visits, c, registry); bindPage(visits); return; }   // first time: open on a client that has history
        page.querySelectorAll("[data-cnt]").forEach((el) => { el.textContent = visitsLabel(c[el.dataset.cnt]) + " ↗"; });
      });
    }
    else if (st.tab === "more") page.innerHTML = moreView();
    else page.innerHTML = jobsView(visits);

    bindPage(visits);
  }

  function bindPage(visits) {
    // Job card → job detail
    page.querySelectorAll("[data-job]").forEach((b) => b.onclick = () => { st.job = Number(b.dataset.job); render(); });
    // Back from job detail → always return to jobs list
    const backJob = page.querySelector("[data-back-job]");
    if (backJob) backJob.onclick = () => { st.job = null; st.visit = null; st.tab = "jobs"; render(); };
    // Start / Resume job → visit detail inside job
    page.querySelectorAll("[data-startjob]").forEach((b) => b.onclick = () => {
      st.visit = Number(b.dataset.startjob);
      st.unit = null;
      render();
    });
    // Submit for review
    page.querySelectorAll("[data-submitjob]").forEach((b) => b.onclick = () => submitForReview(visits, Number(b.dataset.submitjob)));
    // Equipment row in job detail / history → checklist entry or unit history
    page.querySelectorAll("[data-vunit]").forEach((b) => b.onclick = () => {
      const [vi, ji] = b.dataset.vunit.split(":").map(Number);
      if (st.tab === "units" && b.dataset.equipId) {
        st.unitsScrollTop = page.scrollTop;
        st.equip = { id: b.dataset.equipId, name: b.dataset.equipName, serial: b.dataset.equipSerial, sub: b.dataset.equipSub };
        st.histSection = null;
      } else {
        st.visit = vi; st.unit = ji;
        st.job = vi;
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
    page.querySelectorAll("[data-hist-unit]").forEach((b) => b.onclick = () => openUnitSheet(visits, b.dataset.histUnit));
    const pick = page.querySelector("[data-hist-client]");
    if (pick) pick.onchange = () => { st.histClient = pick.value; render(); };
    // Job filter buttons
    page.querySelectorAll("[data-filter]").forEach((b) => b.onclick = () => { st.jobFilter = b.dataset.filter; render(); });
    // Review queue card → review detail
    page.querySelectorAll("[data-review]").forEach((b) => b.onclick = () => { st.reviewId = Number(b.dataset.review); render(); });
    // Back from review detail → always return to review queue
    const backReview = page.querySelector("[data-back-review]");
    if (backReview) backReview.onclick = () => { st.reviewId = null; st.tab = "review"; render(); };
    // Approve / return
    page.querySelectorAll("[data-approve-job]").forEach((b) => b.onclick = () => approveJob(b.dataset.approveJob, visits));
    page.querySelectorAll("[data-return-job]").forEach((b) => b.onclick = () => {
      const notes = document.getElementById("rv-notes")?.value?.trim() || "";
      returnJob(b.dataset.returnJob, notes, visits);
    });
    // Logout
    const logoutBtn = document.getElementById("logout-btn");
    if (logoutBtn) logoutBtn.onclick = async () => {
      if (!confirm("Sign out?")) return;
      await sb.auth.signOut();
      st.user = null;
      loginView();
    };
  }

  // ---------- sign in ----------
  function loginView() {
    hideSplash();
    nav.hidden = true; saveBar.hidden = true;
    page.innerHTML = `<div class="login card"><div class="title">Sign in</div>
      <label>Email</label><input id="em" type="email" autocomplete="username" placeholder="your@email.com">
      <label>Password</label>
      <div class="pw-wrap"><input id="pw" type="password" autocomplete="current-password" placeholder="••••••••"><button class="pw-eye" id="pw-eye" type="button">👁</button></div>
      <button class="btn teal" id="go" style="width:100%;margin-top:14px">Sign in</button>
      <div class="msg" id="lm"></div></div>`;
    document.getElementById("pw-eye").onclick = () => {
      const p = document.getElementById("pw"); p.type = p.type === "password" ? "text" : "password";
    };
    document.getElementById("go").onclick = async () => {
      const { error } = await withBusy(document.getElementById("go"), "Signing in…", () =>
        sb.auth.signInWithPassword({ email: document.getElementById("em").value.trim(), password: document.getElementById("pw").value })
      );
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
    if (!session && !cached.length) {
      page.innerHTML = `<div class="notice">Connect to the internet once and sign in to download the visits. After that the app works offline.</div>`;
      return;
    }
    if (session) st.user = await loadProfile();
    buildNav();
    if (navigator.onLine && session) { try { await downloadAll(); } catch (e) { /* keep the cached copy */ } }
    await sendQueue();
    await showStatus();
    render();
  }

  document.getElementById("dl").onclick = downloadNow;
  window.addEventListener("online", async () => { await sendQueue(); await showStatus(); });
  window.addEventListener("offline", showStatus);

  start();
})();
