// AirLogic Field Entry sync engine (two-way, offline-first).
//
//   server snapshot  +  pending changes ("ops")  =  what the phone shows
//
// * Every change the technician makes becomes an op with a stable id (line:<id>, visit:<id>, status:<id>:<action>,
//   job:<jobId> for one AC unit's findings, photo:<uuid>). Ops are stored on the phone until the server confirms them, and sending one twice is harmless.
// * Sync = push the ops, then pull the technician's visits. "Synced" is only reported after both succeeded and
//   nothing is left waiting.
// * Conflicts: each op remembers the value the phone last saw from the server (its base). If the server value
//   differs from both the base and the new value, someone else changed it. The op is held (never overwritten) and the
//   technician chooses "Keep mine" or "Use website's".
(function (root) {
  "use strict";

  const UNKNOWN = "__unknown__";           // base of a change queued by an older version of the app
  const FIELDS = ["diagnosis", "work_performed", "recommendations"];  // visit fields the phone may change
  const SUBMITTED = ["review", "approved", "invoiced", "closed"];
  const LOCKED = ["review", "approved", "invoiced", "cancelled"];     // states in which the phone may not edit

  const VISIT_FULL = "id,reference,client_id,visit_date,state,dispatch_status,scheduled_at,scheduled_end_at,sublocation,technician_id,technician_name,senior_technician_id,assigned_to,review_notes,service_details,request_details,customer_concern,priority,is_demo,diagnosis,work_performed,recommendations,started_at,finished_at,updated_at,equipment_id,clients(id,name,address,phone,contact_person)";
  const VISIT_NO_TIMES = VISIT_FULL.replace("started_at,finished_at,", "");
  const VISIT_BASE = "id,reference,client_id,visit_date,state,sublocation,technician_name,assigned_to,review_notes,updated_at,clients(id,name,address,phone)";
  const VISIT_LISTS = [VISIT_FULL, VISIT_NO_TIMES, VISIT_BASE];
  const JOB_BASE = "id,visit_id,equipment(id,name,model,serial_number,install_year,sublocations(name)),checklist_lines(id,phase,key,label,value,section,standard)";
  // Findings are kept per AC unit (service_jobs), from migration 038. Older databases fall back to JOB_BASE.
  const JOB_FINDINGS = JOB_BASE + ",diagnosis,work_performed,recommendations,updated_at";
  // Who marked a unit done and when is kept on the unit itself (migration 040). Older databases fall back to JOB_FINDINGS, then JOB_BASE.
  const JOB_SELECT = JOB_FINDINGS + ",completed_at,completed_by,completed_by_name";
  const JOB_FIELDS = ["diagnosis", "work_performed", "recommendations"];

  // ---- small helpers --------------------------------------------------------------------------------------------
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const norm = (v) => (v === undefined || v === "" ? null : v);
  const same = (a, b) => JSON.stringify(norm(Array.isArray(a) ? a.map((x) => String(x ?? "").trim()).filter(Boolean) : a)) === JSON.stringify(norm(Array.isArray(b) ? b.map((x) => String(x ?? "").trim()).filter(Boolean) : b));
  const isMissingCol = (e) => Boolean(e) && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find the .* column/i.test(e.message || ""));
  const isMissingFn = (e) => Boolean(e) && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message || ""));
  const isMissingTable = (e) => Boolean(e) && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST200" || /could not find the table|relation .* does not exist|schema cache/i.test(e.message || ""));
  const isDenied = (e) => Boolean(e) && (e.code === "42501" || /row-level security|permission denied|not allowed/i.test(e.message || ""));
  const isNetwork = (e) => !e || e.name === "TypeError" || e.name === "AbortError" || /failed to fetch|network|load failed|timeout|offline/i.test(e.message || String(e));

  function create(opts) {
    const { sb, store, getUser } = opts;
    const isOnline = opts.isOnline || (() => (typeof navigator === "undefined" ? true : navigator.onLine));
    const clock = opts.now || (() => new Date().toISOString());
    let lastStamp = "";
    const now = () => { let t = clock(); if (t <= lastStamp) t = new Date(Date.parse(lastStamp) + 1).toISOString(); lastStamp = t; return t; };
    const uuid = opts.uuid || (() => (root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); })));
    const setT = opts.setTimeout || ((f, ms) => root.setTimeout(f, ms));
    const clearT = opts.clearTimeout || ((h) => root.clearTimeout(h));
    const listeners = new Set();

    let ops = [];            // pending changes, mirrors the store
    let running = null;      // the sync in progress (only one at a time)
    let lastSyncedAt = null; // when the server last confirmed a full push + pull
    let lastError = null;
    let retryHandle = null, debounceHandle = null, retryStep = 0;
    let caps = { visitCols: "full", jobCols: "full", photoJob: true };  // which database version we are talking to

    // ---- status -----------------------------------------------------------------------------------------------------
    function status() {
      const conflicts = ops.filter((o) => o.state === "conflict");
      const waiting = ops.filter((o) => o.state !== "conflict");
      let code, label, detail = "";
      if (running) { code = "syncing"; label = "Syncing"; }
      else if (conflicts.length || (lastError && isOnline())) {
        code = "failed"; label = "Failed";
        detail = conflicts.length ? `${conflicts.length} change${conflicts.length > 1 ? "s" : ""} need your decision` : lastError;
      } else if (waiting.length || !lastSyncedAt) {
        code = "waiting"; label = "Waiting to sync";
        detail = !isOnline() ? "Offline. Changes are saved on this phone and will be sent when you reconnect." : waiting.length ? `${waiting.length} change${waiting.length > 1 ? "s" : ""} not sent yet` : "Not synced yet";
      } else { code = "synced"; label = "Synced"; detail = isOnline() ? "" : "Offline. Showing data from the last sync."; }
      return { code, label, detail, pending: waiting.length, conflicts: conflicts.length, lastSyncedAt, error: lastError, online: isOnline() };
    }
    const emit = () => { const s = status(); listeners.forEach((f) => { try { f(s); } catch (e) { /* a broken listener must not stop sync */ } }); };
    const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

    // ---- ops store --------------------------------------------------------------------------------------------------
    async function loadOps() { ops = (await store.opsAll()).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)); }
    async function putOp(op) { await store.opPut(op); const i = ops.findIndex((o) => o.opId === op.opId); if (i >= 0) ops[i] = op; else ops.push(op); }
    async function delOp(opId) { await store.opDel(opId); ops = ops.filter((o) => o.opId !== opId); }
    const getOp = (opId) => ops.find((o) => o.opId === opId);

    async function server() { return (await store.kvGet("server")) || { userId: null, pulledAt: null, visits: [] }; }
    async function saveServer(s) { await store.kvSet("server", s); }
    async function patchServer(fn) { const s = await server(); fn(s); await saveServer(s); }
    const findVisit = (s, id) => s.visits.find((x) => x.visit.id === id);
    function findLine(s, lineId) {
      for (const x of s.visits) for (const j of x.jobs) for (const c of j.checklist_lines || []) if (c.id === lineId) return { x, j, c };
      return null;
    }

    // ---- what the phone shows ---------------------------------------------------------------------------------------
    async function view() {
      const s = clone(await server());
      for (const op of ops) {
        if (op.type === "line") {
          const f = findLine(s, op.lineId); if (!f) continue;
          f.c.value = op.value; f.c._pending = true; if (op.state === "conflict") f.c._conflict = op.opId;
        } else if (op.type === "visit") {
          const x = findVisit(s, op.visitId); if (!x) continue;
          Object.assign(x.visit, clone(op.fields)); x.visit._pending = true;
          if (op.state === "conflict") x.visit._conflict = op.opId;
        } else if (op.type === "status") {
          const x = findVisit(s, op.visitId); if (!x) continue;
          if (op.action === "start") { if (x.visit.dispatch_status !== "completed") x.visit.dispatch_status = "in_progress"; x.visit.started_at = x.visit.started_at || op.at; }
          if (op.action === "complete" && x.visit.state !== "review") x.visit.dispatch_status = "completed";
          if (op.action === "reopen" && x.visit.dispatch_status === "completed") x.visit.dispatch_status = "in_progress";
          if (op.action === "submit") { x.visit.state = "review"; x.visit.finished_at = op.at; }
          x.visit._pendingStatus = true;
          if (op.state === "conflict") x.visit._conflict = op.opId;
        } else if (op.type === "job") {
          const x = findVisit(s, op.visitId), j = x && x.jobs.find((q) => q.id === op.jobId); if (!j) continue;
          Object.assign(j, clone(op.fields)); j._pending = true;
          if (op.state === "conflict") j._conflict = op.opId;
        } else if (op.type === "jobdone") {
          const x = findVisit(s, op.visitId), j = x && x.jobs.find((q) => q.id === op.jobId); if (!j) continue;
          if (op.done) Object.assign(j, { completed_at: op.at, completed_by: op.by || null, completed_by_name: op.byName || null });
          else Object.assign(j, { completed_at: null, completed_by: null, completed_by_name: null });
          j._donePending = true;
          if (op.state === "conflict") j._doneConflict = op.opId;
        } else if (op.type === "quote") {
          const x = findVisit(s, op.visitId); if (!x) continue;
          x.quote = { ...(x.quote || {}), ...clone(op.quote), status: (x.quote && x.quote.status) || "saved", _pending: true };
          if (op.state === "conflict") x.quote._conflict = op.opId;
        } else if (op.type === "photo") {
          const x = findVisit(s, op.photo.visit_id); if (!x) continue;
          if (!(x.photos || []).some((p) => p.id === op.photo.id)) (x.photos = x.photos || []).push({ ...op.photo, _pending: true });
        }
      }
      // Visits sent in before units were marked done one by one: a unit whose every reading is filled counts as done.
      for (const x of s.visits) if (SUBMITTED.includes(x.visit.state)) for (const j of x.jobs) if (!j.completed_at && (j.checklist_lines || []).length && j.checklist_lines.every((c) => c.value != null)) j._legacyDone = true;
      return s.visits;
    }

    // ---- changes made on the phone ---------------------------------------------------------------------------------
    function touched() { emit(); if (isOnline()) { clearT(debounceHandle); debounceHandle = setT(() => { sync("edit").catch(() => {}); }, 800); } }

    async function setLine(visitId, lineId, value) {
      const s = await server(), f = findLine(s, lineId);
      if (!f) throw new Error("This inspection line is not on the phone any more. Sync and try again.");
      const val = norm(typeof value === "string" ? value.trim() : value), id = "line:" + lineId, old = getOp(id);
      const base = old ? old.base : norm(f.c.value);
      if (same(val, base) && old && old.base !== UNKNOWN) { await delOp(id); touched(); return false; }
      if (!old && same(val, base)) return false;
      await putOp({ opId: id, type: "line", visitId, lineId, value: val, base, createdAt: old ? old.createdAt : now(), state: "pending", error: null });
      touched(); return true;
    }

    async function saveFindings(visitId, fields) {
      const s = await server(), x = findVisit(s, visitId); if (!x) throw new Error("Visit not found on the phone.");
      const id = "visit:" + visitId, old = getOp(id), base = old ? { ...old.base } : {}, keep = old ? { ...old.fields } : {};
      for (const f of FIELDS) {
        if (!(f in fields)) continue;
        let v = fields[f]; if (Array.isArray(v)) v = v.map((t) => String(t ?? "").trim()).filter(Boolean); else v = norm(typeof v === "string" ? v.trim() : v);
        if (!(f in base)) base[f] = clone(x.visit[f] ?? null);
        if (same(v, base[f])) delete keep[f]; else keep[f] = v;
      }
      if (!Object.keys(keep).length) { if (old) await delOp(id); touched(); return false; }
      await putOp({ opId: id, type: "visit", visitId, fields: keep, base, createdAt: old ? old.createdAt : now(), state: "pending", error: null });
      touched(); return true;
    }

    // Findings for ONE AC unit. Saved under that unit's service job so units never mix.
    async function saveJobFindings(visitId, jobId, fields) {
      const s = await server(), x = findVisit(s, visitId), j = x && x.jobs.find((q) => q.id === jobId);
      if (!j) throw new Error("This unit is not on the phone any more. Sync and try again.");
      const id = "job:" + jobId, old = getOp(id), base = old ? { ...old.base } : {}, keep = old ? { ...old.fields } : {};
      for (const f of JOB_FIELDS) {
        if (!(f in fields)) continue;
        let v = fields[f]; if (Array.isArray(v)) v = v.map((t) => String(t ?? "").trim()).filter(Boolean); else v = norm(typeof v === "string" ? v.trim() : v);
        if (!(f in base)) base[f] = clone(j[f] ?? null);
        if (same(v, base[f])) delete keep[f]; else keep[f] = v;
      }
      if (!Object.keys(keep).length) { if (old) await delOp(id); touched(); return false; }
      await putOp({ opId: id, type: "job", visitId, jobId, fields: keep, base, createdAt: old ? old.createdAt : now(), state: "pending", error: null });
      touched(); return true;
    }
    // Mark ONE AC unit done (or reopen it). Records who and when, starts the visit if it was not started, and never touches
    // the unit's readings, findings or photos. The visit itself stays in progress until it is submitted.
    async function setJobDone(visitId, jobId, isDone) {
      const s = await server(), x = findVisit(s, visitId), j = x && x.jobs.find((q) => q.id === jobId);
      if (!j) throw new Error("This unit is not on the phone any more. Sync and try again.");
      if ((LOCKED.includes(x.visit.state) && x.visit.state !== "review") || x.visit.dispatch_status === "cancelled") throw new Error("This visit is locked, so its units can't be changed.");
      const id = "jobdone:" + jobId, old = getOp(id), base = old ? old.base : (j.completed_at ? true : false);
      if (Boolean(isDone) === base && !old) return false;
      if (Boolean(isDone) === base && old && old.base !== UNKNOWN) { await delOp(id); touched(); return true; }
      const user = getUser() || {};
      await putOp({ opId: id, type: "jobdone", visitId, jobId, done: Boolean(isDone), at: now(), by: user.id || null, byName: user.name || null, base, createdAt: old ? old.createdAt : now(), state: "pending", error: null });
      if (isDone) await startVisit(visitId).catch(() => {});
      await syncVisitDone(visitId, isDone);
      touched(); return true;
    }
    // What is happening to this unit's findings and photos: none | saved | syncing | held. "synced" is only ever shown by
    // the screen after a save of its own, once nothing is left waiting (the server has confirmed it).
    function jobSaveState(jobId) {
      const mine = ops.filter((o) => (o.type === "job" && o.jobId === jobId) || (o.type === "photo" && o.photo.job_id === jobId));
      if (!mine.length) return "none";
      if (mine.some((o) => o.state === "conflict")) return "held";
      return running ? "syncing" : "saved";
    }

    // The visit's quotation. ONE per visit (the server enforces it), so saving again only changes the same quotation.
    // Saving never changes the visit's status. The whole quotation is one change: the phone keeps it until the server confirms it.
    async function saveQuotation(visitId, q) {
      const s = await server(), x = findVisit(s, visitId); if (!x) throw new Error("Visit not found on the phone.");
      if (LOCKED.includes(x.visit.state) || x.visit.dispatch_status === "cancelled") throw new Error("This visit is locked, so its quotation can't be changed.");
      if (x.quote && x.quote.status === "approved") throw new Error("This quotation was approved, so it can't be changed.");
      const id = "quote:" + visitId, old = getOp(id);
      const qid = (old && old.quote && old.quote.id) || (x.quote && x.quote.id) || uuid();
      const lines = (q.lines || []).map((l, i) => ({ id: l.id || uuid(), item_id: l.item_id || null, name: String(l.name || "").trim(), qty: Math.max(1, Math.floor(Number(l.qty) || 1)), unit_price: Number(l.unit_price) || 0, amount: Math.round((Math.max(1, Math.floor(Number(l.qty) || 1)) * (Number(l.unit_price) || 0)) * 100) / 100, sort_order: i }));
      const quote = { id: qid, visit_id: visitId, client_id: x.visit.client_id || null, quote_type: q.quote_type === "retainer" ? "retainer" : "one_time", prepay: Boolean(q.prepay), remarks: norm(typeof q.remarks === "string" ? q.remarks.trim() : q.remarks), subtotal: Number(q.subtotal) || 0, discount_pct: Number(q.discount_pct) || 0, discount_amount: Number(q.discount_amount) || 0, minimum_adjust: Number(q.minimum_adjust) || 0, total: Number(q.total) || 0, lines };
      const base = old ? old.base : (x.quote ? (x.quote.updated_at || null) : null);
      await putOp({ opId: id, type: "quote", visitId, quote, base, createdAt: old ? old.createdAt : now(), state: "pending", error: null });
      touched(); return qid;
    }

    async function startVisit(visitId, at) {
      const id = "status:" + visitId + ":start"; if (getOp(id)) return false;
      const x = findVisit(await server(), visitId); if (!x) return false;
      if (x.visit.dispatch_status === "in_progress" || x.visit.started_at || LOCKED.includes(x.visit.state)) return false;
      await putOp({ opId: id, type: "status", action: "start", visitId, at: at || now(), createdAt: now(), state: "pending", error: null });
      touched(); return true;
    }
    async function submitVisit(visitId, at) {
      const id = "status:" + visitId + ":submit"; if (getOp(id)) return false;
      await putOp({ opId: id, type: "status", action: "submit", visitId, at: at || now(), createdAt: now(), state: "pending", error: null });
      touched(); return true;
    }
    async function addPhoto(visitId, image, jobId) {
      const user = getUser() || {}, photo = { id: uuid(), visit_id: visitId, job_id: jobId || null, image, created_by: user.id || null, created_at: now() };
      await putOp({ opId: "photo:" + photo.id, type: "photo", photo, createdAt: now(), state: "pending", error: null });
      touched(); return photo.id;
    }

    async function resolve(opId, choice) {
      const op = getOp(opId); if (!op) return;
      if (choice === "mine" && op.kind === "changed") {
        const nb = clone(op.server || {});
        if (op.type === "line") op.base = norm(op.serverValue);
        else if (op.type === "visit" || op.type === "job") op.base = { ...op.base, ...nb };
        else if (op.type === "quote") op.base = op.serverUpdatedAt || null;
        op.state = "pending"; op.error = null; op.kind = null; await putOp(op);
      } else await delOp(opId);
      lastError = null; touched();
    }
    const conflicts = () => ops.filter((o) => o.state === "conflict").map((o) => ({ opId: o.opId, type: o.type, kind: o.kind, message: o.error, visitId: o.visitId, jobId: o.jobId, lineId: o.lineId, mine: o.type === "line" ? o.value : o.fields, theirs: o.type === "line" ? o.serverValue : o.server }));

    // ---- push -------------------------------------------------------------------------------------------------------
    const hold = async (op, kind, message, extra) => { Object.assign(op, { state: "conflict", kind, error: message }, extra || {}); await putOp(op); };
    const done = async (op) => { await delOp(op.opId); };

    async function pushLine(op) {
      let lastSeen, sawSame = 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await sb.from("checklist_lines").select("id,value").eq("id", op.lineId).maybeSingle();
        if (r.error) throw r.error;
        if (!r.data) return hold(op, "gone", "This inspection line no longer exists on the server.");
        const srv = norm(r.data.value);
        if (same(srv, op.value)) { await patchServer((s) => { const f = findLine(s, op.lineId); if (f) f.c.value = op.value; }); return done(op); }
        if (op.base === UNKNOWN ? srv !== null : !same(srv, op.base)) return hold(op, "changed", "The website has a different value for this reading.", { serverValue: srv });
        let u = sb.from("checklist_lines").update({ value: op.value }).eq("id", op.lineId);
        u = srv === null ? u.is("value", null) : u.eq("value", srv);
        const w = await u.select("id");
        if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this reading."); throw w.error; }
        if (w.data && w.data.length) { await patchServer((s) => { const f = findLine(s, op.lineId); if (f) f.c.value = op.value; }); return done(op); }
        sawSame = same(lastSeen, srv) ? sawSame + 1 : 0; lastSeen = srv;
        if (sawSame >= 1) return hold(op, "denied", "The server did not accept this change. It may be locked or no longer assigned to you.");
      }
      return hold(op, "changed", "The reading kept changing on the website.", { serverValue: lastSeen });
    }

    async function visitRow(id, cols) {
      let r = await sb.from("service_visits").select(cols).eq("id", id).maybeSingle();
      return r;
    }
    async function patchVisit(id, patch, updatedAt, timed) {
      let u = sb.from("service_visits").update(patch).eq("id", id);
      if (updatedAt) u = u.eq("updated_at", updatedAt);
      return u.select("id,updated_at,state,dispatch_status" + (timed ? ",started_at,finished_at" : ""));
    }

    async function pushVisitFields(op) {
      const names = Object.keys(op.fields);
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await visitRow(op.visitId, [...names, "state", "updated_at"].join(","));
        if (r.error) { if (isMissingCol(r.error)) return hold(op, "denied", "The database needs the latest update before findings and photos can sync."); throw r.error; }
        if (!r.data) return hold(op, "gone", "This visit is no longer assigned to you.");
        const row = r.data;
        if (LOCKED.includes(row.state)) return hold(op, "locked", `This visit is already ${row.state === "review" ? "in review" : row.state}. Your findings were not sent.`);
        const patch = {}, clash = {};
        for (const f of names) {
          const srv = row[f] === undefined ? null : row[f];
          if (same(srv, op.fields[f])) continue;
          if (op.base[f] !== undefined && same(srv, op.base[f])) patch[f] = op.fields[f]; else clash[f] = srv;
        }
        if (Object.keys(patch).length) {
          const w = await patchVisit(op.visitId, patch, row.updated_at);
          if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this visit."); if (isMissingCol(w.error)) return hold(op, "denied", "The database needs the latest update before findings and photos can sync."); throw w.error; }
          if (!w.data || !w.data.length) continue;   // changed while we were writing: look again
          await patchServer((s) => { const x = findVisit(s, op.visitId); if (x) { Object.assign(x.visit, clone(patch)); x.visit.updated_at = w.data[0].updated_at; } });
          for (const f of Object.keys(patch)) { delete op.fields[f]; delete op.base[f]; }
        } else {
          for (const f of names) if (same(row[f] === undefined ? null : row[f], op.fields[f]) && !(f in clash)) { delete op.fields[f]; delete op.base[f]; }
        }
        if (Object.keys(clash).length) {
          for (const f of Object.keys(op.fields)) if (!(f in clash)) { delete op.fields[f]; delete op.base[f]; }
          return hold(op, "changed", "The website has different " + Object.keys(clash).map((f) => f.replace("_", " ")).join(", ") + " for this visit.", { server: clash });
        }
        return done(op);
      }
      return hold(op, "changed", "The visit kept changing on the website. Try again.");
    }

    async function pushJobFields(op) {
      const names = Object.keys(op.fields), missing = "The database needs the latest update (migration 038) before unit findings can sync.";
      for (let attempt = 0; attempt < 3; attempt++) {
        const vr = await visitRow(op.visitId, "state,updated_at");
        if (vr.error) throw vr.error;
        if (!vr.data) return hold(op, "gone", "This visit is no longer assigned to you.");
        if (LOCKED.includes(vr.data.state)) return hold(op, "locked", `This visit is already ${vr.data.state === "review" ? "in review" : vr.data.state}. Your findings were not sent.`);
        const r = await sb.from("service_jobs").select([...names, "updated_at"].join(",")).eq("id", op.jobId).maybeSingle();
        if (r.error) { if (isMissingCol(r.error)) return hold(op, "denied", missing); throw r.error; }
        if (!r.data) return hold(op, "gone", "This unit is no longer on the visit.");
        const row = r.data, patch = {}, clash = {};
        for (const f of names) {
          const srv = row[f] === undefined ? null : row[f];
          if (same(srv, op.fields[f])) continue;
          if (op.base[f] !== undefined && same(srv, op.base[f])) patch[f] = op.fields[f]; else clash[f] = srv;
        }
        if (Object.keys(patch).length) {
          const w = await sb.from("service_jobs").update(patch).eq("id", op.jobId).eq("updated_at", row.updated_at).select("id,updated_at");
          if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this unit."); if (isMissingCol(w.error)) return hold(op, "denied", missing); throw w.error; }
          if (!w.data || !w.data.length) continue;   // changed while we were writing: look again
          await patchServer((s) => { const x = findVisit(s, op.visitId), j = x && x.jobs.find((q) => q.id === op.jobId); if (j) { Object.assign(j, clone(patch)); j.updated_at = w.data[0].updated_at; } });
          for (const f of Object.keys(patch)) { delete op.fields[f]; delete op.base[f]; }
        } else {
          for (const f of names) if (same(row[f] === undefined ? null : row[f], op.fields[f]) && !(f in clash)) { delete op.fields[f]; delete op.base[f]; }
        }
        if (Object.keys(clash).length) {
          for (const f of Object.keys(op.fields)) if (!(f in clash)) { delete op.fields[f]; delete op.base[f]; }
          return hold(op, "changed", "The website has different " + Object.keys(clash).map((f) => f.replace("_", " ")).join(", ") + " for this unit.", { server: clash });
        }
        return done(op);
      }
      return hold(op, "changed", "This unit kept changing on the website. Try again.");
    }

    // The visit is Completed (and leaves the website's Assigned Jobs) only when EVERY unit on it is done. Reopening a unit
    // takes it back to In Progress. Submitting for review is still a separate step.
    async function syncVisitDone(visitId, justDone) {
      const x = findVisit(await server(), visitId); if (!x) return;
      const vx = (await view()).find((q) => q.visit.id === visitId); if (!vx) return;
      const id = "status:" + visitId + ":complete", old = getOp(id), atServer = x.visit.dispatch_status === "completed";
      const all = vx.jobs.length > 0 && vx.jobs.every((j) => j.completed_at);
      let action = null;
      if (all && !atServer) action = "complete";
      else if (!all && !justDone && atServer) action = "reopen";
      if (!action) { if (old) await delOp(id); return; }
      if (old && old.action === action) return;
      await putOp({ opId: id, type: "status", action, visitId, at: now(), createdAt: now(), state: "pending", error: null });
    }

    async function pushJobDone(op) {
      const missing = "The database needs the latest update (migration 040) before Mark Done can sync.";
      const vr = await visitRow(op.visitId, "state,updated_at");
      if (vr.error) throw vr.error;
      if (!vr.data) return hold(op, "gone", "This visit is no longer assigned to you.");
      if (LOCKED.includes(vr.data.state) && vr.data.state !== "review") return hold(op, "locked", `This visit is already ${vr.data.state === "review" ? "in review" : vr.data.state}. Mark Done was not sent.`);
      const r = await sb.from("service_jobs").select("completed_at,completed_by,completed_by_name,updated_at").eq("id", op.jobId).maybeSingle();
      if (r.error) { if (isMissingCol(r.error)) return hold(op, "denied", missing); throw r.error; }
      if (!r.data) return hold(op, "gone", "This unit is no longer on the visit.");
      if (Boolean(r.data.completed_at) === op.done) return done(op);   // already so (this or an earlier retry)
      const patch = op.done ? { completed_at: op.at, completed_by: op.by, completed_by_name: op.byName } : { completed_at: null, completed_by: null, completed_by_name: null };
      const w = await sb.from("service_jobs").update(patch).eq("id", op.jobId).select("id,updated_at");
      if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this unit."); if (isMissingCol(w.error)) return hold(op, "denied", missing); throw w.error; }
      if (!w.data || !w.data.length) return hold(op, "gone", "This unit is no longer on the visit.");
      await patchServer((sn) => { const x = findVisit(sn, op.visitId), j = x && x.jobs.find((q) => q.id === op.jobId); if (j) { Object.assign(j, patch); j.updated_at = w.data[0].updated_at; } });
      return done(op);
    }

    async function pushStatus(op) {
      for (let attempt = 0; attempt < 3; attempt++) {
        let cols = "state,dispatch_status,started_at,finished_at,updated_at,technician_id,technician_name", r = await visitRow(op.visitId, cols);
        if (r.error && isMissingCol(r.error)) { cols = "state,dispatch_status,updated_at"; r = await visitRow(op.visitId, cols); }
        if (r.error) throw r.error;
        if (!r.data) return hold(op, "gone", "This visit is no longer assigned to you.");
        const row = r.data, timed = "started_at" in row;
        if (row.state === "cancelled" || row.dispatch_status === "cancelled") return hold(op, "locked", "This visit was cancelled on the website.");
        let patch = null;
        if (op.action === "start") {
          if (row.dispatch_status === "in_progress" || row.dispatch_status === "completed" || ["review", "approved", "invoiced"].includes(row.state)) return done(op);   // already started (this or an earlier retry)
          patch = { dispatch_status: "in_progress" }; if (timed && !row.started_at) patch.started_at = op.at;
        } else if (op.action === "complete") {
          if (row.dispatch_status === "completed" || ["review", "approved", "invoiced"].includes(row.state)) return done(op);
          patch = { dispatch_status: "completed" };
        } else if (op.action === "reopen") {
          if (row.dispatch_status !== "completed" || ["review", "approved", "invoiced"].includes(row.state)) return done(op);
          patch = { dispatch_status: "in_progress" };
        } else {
          if (row.state === "review" || row.state === "approved" || row.state === "invoiced") return done(op);                                                    // already submitted
          if (ops.some((o) => o.visitId === op.visitId && o.state === "conflict" && o.opId !== op.opId)) return;                                               // wait for the decision
          patch = { state: "review" }; if (timed) patch.finished_at = op.at;
          // A visit nobody was assigned to (started from the phone) records who submitted it, so the website never shows it as "Unassigned".
          const u = getUser();
          if (u && u.id && "technician_id" in row && !row.technician_id && !row.technician_name) { patch.technician_id = u.id; if (u.name) patch.technician_name = u.name; }
        }
        const w = await patchVisit(op.visitId, patch, row.updated_at, timed);
        if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this visit's status."); throw w.error; }
        if (!w.data || !w.data.length) continue;
        await patchServer((s) => { const x = findVisit(s, op.visitId); if (x) { Object.assign(x.visit, w.data[0]); } });
        if (op.action === "submit") { try { await sb.from("quotations").update({ status: "submitted" }).eq("visit_id", op.visitId).in("status", ["saved", "returned"]); } catch (e) { /* quotation table not there yet: nothing to submit */ } }
        return done(op);
      }
      return hold(op, "changed", "The visit kept changing on the website. Try again.");
    }

    async function pushQuote(op) {
      const q = op.quote, missing = "The database needs the latest update (migration 047) before quotations can sync.";
      const vr = await visitRow(op.visitId, "state,dispatch_status");
      if (vr.error) throw vr.error;
      if (!vr.data) return hold(op, "gone", "This visit is no longer assigned to you.");
      if (["approved", "invoiced", "cancelled"].includes(vr.data.state) || vr.data.dispatch_status === "cancelled") return hold(op, "locked", "This visit is already " + vr.data.state + ". The quotation was not sent.");
      const r = await sb.from("quotations").select("id,status,updated_at,total").eq("visit_id", op.visitId).maybeSingle();
      if (r.error) { if (isMissingTable(r.error) || isMissingCol(r.error)) return hold(op, "denied", missing); throw r.error; }
      const body = { quote_type: q.quote_type, prepay: q.prepay, remarks: q.remarks, subtotal: q.subtotal, discount_pct: q.discount_pct, discount_amount: q.discount_amount, minimum_adjust: q.minimum_adjust, total: q.total, client_id: q.client_id };
      let qid;
      if (r.data) {
        qid = r.data.id;
        if (r.data.status === "approved") return hold(op, "locked", "The manager already approved this quotation. Your change was not sent.");
        if (op.base !== UNKNOWN && (r.data.updated_at || null) !== (op.base || null) && r.data.total !== q.total) return hold(op, "changed", "The website has a different quotation for this visit.", { serverUpdatedAt: r.data.updated_at, serverTotal: r.data.total });
        const w = await sb.from("quotations").update({ ...body, status: r.data.status === "returned" ? "returned" : r.data.status }).eq("id", qid).select("id");
        if (w.error) { if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to change this quotation."); throw w.error; }
      } else {
        const ins = await sb.from("quotations").insert({ id: q.id, visit_id: op.visitId, status: "saved", ...body });
        if (ins.error) {
          if (ins.error.code === "23505") return;   // another copy was created a moment ago: look again next time (never a duplicate)
          if (isDenied(ins.error)) return hold(op, "denied", "You are not allowed to save a quotation here.");
          throw ins.error;
        }
        qid = q.id;
      }
      // Lines: remove the ones taken off, then save the rest (same ids, so repeating this is harmless).
      const keep = q.lines.map((l) => l.id);
      const have = await sb.from("quotation_lines").select("id").eq("quotation_id", qid);
      if (have.error) throw have.error;
      const drop = (have.data || []).map((l) => l.id).filter((id) => !keep.includes(id));
      if (drop.length) { const d = await sb.from("quotation_lines").delete().in("id", drop); if (d.error) throw d.error; }
      if (q.lines.length) {
        const up = await sb.from("quotation_lines").upsert(q.lines.map((l) => ({ id: l.id, quotation_id: qid, item_id: l.item_id, name: l.name, qty: l.qty, unit_price: l.unit_price, amount: l.amount, sort_order: l.sort_order })), { onConflict: "id" });
        if (up.error) { if (isDenied(up.error)) return hold(op, "denied", "You are not allowed to change this quotation."); throw up.error; }
      }
      return done(op);
    }

    async function pushPhoto(op) {
      const p = op.photo;
      const row = { id: p.id, visit_id: p.visit_id, image: p.image, created_by: p.created_by, created_at: p.created_at };
      if (p.job_id) row.job_id = p.job_id;
      let w = await sb.from("service_report_photos").upsert(row, { onConflict: "id", ignoreDuplicates: true });
      if (w.error && p.job_id && isMissingCol(w.error)) {   // database not updated yet: keep the photo on the visit rather than losing it
        const { job_id, ...plain } = row;
        w = await sb.from("service_report_photos").upsert(plain, { onConflict: "id", ignoreDuplicates: true });
      }
      if (w.error) {
        const why = [w.error.code, w.error.message].filter(Boolean).join(" · ");
        if (isDenied(w.error)) return hold(op, "denied", "You are not allowed to add photos to this visit." + (why ? " (" + why + ")" : ""));
        throw w.error;
      }
      await patchServer((s) => { const x = findVisit(s, p.visit_id); if (x && !(x.photos || []).some((q) => q.id === p.id)) (x.photos = x.photos || []).push({ id: p.id, job_id: p.job_id || null, image: p.image, created_at: p.created_at }); });
      return done(op);
    }

    async function push() {
      let firstError = null;
      for (const op of ops.slice()) {
        if (op.state === "conflict" || !getOp(op.opId)) continue;
        try {
          if (op.type === "line") await pushLine(op);
          else if (op.type === "visit") await pushVisitFields(op);
          else if (op.type === "job") await pushJobFields(op);
          else if (op.type === "jobdone") await pushJobDone(op);
          else if (op.type === "status") await pushStatus(op);
          else if (op.type === "photo") await pushPhoto(op);
          else if (op.type === "quote") await pushQuote(op);
          else await delOp(op.opId);
          if (getOp(op.opId) && op.state === "pending") { op.error = null; }
        } catch (e) {
          if (isNetwork(e) && !e.code) throw e;                 // connection problem: stop and retry later
          op.state = "pending"; op.error = e.message || String(e); await putOp(op);
          if (!firstError) firstError = e;
        }
      }
      return firstError;
    }

    // ---- pull -------------------------------------------------------------------------------------------------------
    async function fetchVisits(me) {
      const orFilter = [`technician_id.eq.${me.id}`, `senior_technician_id.eq.${me.id}`, `assigned_to.eq.${me.id}`].concat(me.role === "tech" ? [] : ["state.eq.review"]).join(",");
      let lastErr;
      const start = caps.visitCols === "full" ? 0 : caps.visitCols === "no_times" ? 1 : 2;
      for (let i = start; i < VISIT_LISTS.length; i++) {
        // A manager (Admin) works on every open visit; everyone else only on the visits assigned to them.
        let q = sb.from("service_visits").select(VISIT_LISTS[i]).neq("state", "cancelled");
        q = me.role === "manager" ? q.neq("state", "approved").neq("state", "invoiced").neq("state", "closed") : q.or(orFilter);
        const r = await q.order("visit_date", { ascending: false }).limit(150);
        if (!r.error) { caps.visitCols = i === 0 ? "full" : i === 1 ? "no_times" : "base"; return r.data || []; }
        if (!isMissingCol(r.error)) throw r.error;
        lastErr = r.error;
      }
      throw lastErr;
    }

    async function pull() {
      const me = getUser(); if (!me || !me.id) throw new Error("Sign in to sync.");
      const prev = await server();
      let visits = (await fetchVisits(me)).filter((v) => v.dispatch_status !== "cancelled");
      const ids = visits.map((v) => v.id);
      let jobs = [];
      const loadJobs = async () => {
        let r = caps.jobCols === "full" ? await sb.from("service_jobs").select(JOB_SELECT).in("visit_id", ids) : { error: { code: "42703" } };
        if (r.error && isMissingCol(r.error)) { caps.jobCols = "findings"; r = await sb.from("service_jobs").select(JOB_FINDINGS).in("visit_id", ids); }
        if (r.error && isMissingCol(r.error)) { caps.jobCols = "base"; r = await sb.from("service_jobs").select(JOB_BASE).in("visit_id", ids); }
        if (r.error) throw r.error;
        return r.data || [];
      };
      if (ids.length) {
        jobs = await loadJobs();
        // A visit whose unit has no inspection form yet: ask the server to create it (safe to repeat).
        const missing = visits.filter((v) => v.equipment_id && !jobs.some((j) => j.visit_id === v.id && j.equipment && j.equipment.id === v.equipment_id));
        let created = false;
        for (const v of missing) { const g = await sb.rpc("ensure_visit_equipment", { p_visit: v.id }); if (!g.error) created = true; else if (!isMissingFn(g.error) && !isDenied(g.error)) throw g.error; }
        if (created) jobs = await loadJobs();
        // A unit with no inspection form at all: ask the server to give it the full form (safe to repeat).
        // If the database does not have that function yet, stop asking until the next time the app is opened.
        if (caps.seedForm !== false) {
          let seeded = false;
          for (const j of jobs.filter((q) => !(q.checklist_lines || []).length)) {
            const g = await sb.rpc("ensure_job_checklist", { p_job: j.id });
            if (!g.error) seeded = true;
            else if (isMissingFn(g.error)) { caps.seedForm = false; break; }
            else if (!isDenied(g.error)) throw g.error;
          }
          if (seeded) jobs = await loadJobs();
        }
      }
      const photoRows = [];
      if (ids.length) {
        let pr = caps.photoJob ? await sb.from("service_report_photos").select("id,visit_id,job_id,created_at").in("visit_id", ids).order("created_at") : { error: { code: "42703" } };
        if (pr.error && isMissingCol(pr.error)) { caps.photoJob = false; pr = await sb.from("service_report_photos").select("id,visit_id,created_at").in("visit_id", ids).order("created_at"); }
        if (!pr.error) photoRows.push(...(pr.data || []));
      }
      // Quotations (one per visit), the price list and the discount rules. Kept as is if the database has no quotation tables yet.
      let quoteRows = [], quotePrices = prev.quotePrices || [], quoteCfg = prev.quoteCfg || null, quoteOk = true;
      if (ids.length && caps.quote !== false) {
        const qr = await sb.from("quotations").select("id,visit_id,client_id,quote_type,prepay,status,subtotal,discount_pct,discount_amount,minimum_adjust,total,remarks,review_notes,updated_at,quotation_lines(id,item_id,name,qty,unit_price,amount,sort_order)").in("visit_id", ids);
        if (qr.error) { if (isMissingTable(qr.error) || isMissingCol(qr.error)) { caps.quote = false; quoteOk = false; } else throw qr.error; }
        else quoteRows = qr.data || [];
        if (quoteOk) {
          const pr2 = await sb.from("quotation_prices").select("id,kind,name,price,sort_order,active").eq("active", true).order("sort_order");
          if (!pr2.error) quotePrices = pr2.data || [];
          const cf = await sb.from("quotation_config").select("key,value");
          if (!cf.error) { quoteCfg = {}; for (const c of cf.data || []) quoteCfg[c.key] = c.value; }
        }
      }
      const have = new Map();
      for (const x of prev.visits) for (const p of x.photos || []) have.set(p.id, p);
      const need = photoRows.filter((p) => !have.has(p.id)).map((p) => p.id);
      for (let i = 0; i < need.length; i += 4) {
        const r = await sb.from("service_report_photos").select("id,image").in("id", need.slice(i, i + 4));
        if (r.error) throw r.error;
        for (const p of r.data || []) have.set(p.id, { id: p.id, image: p.image });
      }
      const out = visits.map((v) => ({
        visit: v,
        jobs: jobs.filter((j) => j.visit_id === v.id).map((j) => ({ id: j.id, equipment: j.equipment, checklist_lines: j.checklist_lines || [], diagnosis: j.diagnosis ?? null, work_performed: j.work_performed ?? [], recommendations: j.recommendations ?? [], completed_at: j.completed_at ?? null, completed_by: j.completed_by ?? null, completed_by_name: j.completed_by_name ?? null, updated_at: j.updated_at || null })),
        photos: photoRows.filter((p) => p.visit_id === v.id && have.has(p.id)).map((p) => ({ id: p.id, job_id: p.job_id || null, image: have.get(p.id).image, created_at: p.created_at })),
        quote: (() => { const q = quoteRows.find((r) => r.visit_id === v.id); if (!q) return null; const { quotation_lines, ...rest } = q; return { ...rest, lines: (quotation_lines || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)) }; })(),
      }));
      await saveServer({ userId: me.id, pulledAt: now(), visits: out, quotePrices, quoteCfg });
      // Changes waiting for a visit that is no longer on this phone cannot be sent: tell the technician.
      for (const op of ops.slice()) {
        const vid = op.visitId || (op.photo && op.photo.visit_id);
        if (op.state !== "conflict" && vid && !out.some((x) => x.visit.id === vid)) await hold(op, "gone", "This visit is no longer assigned to you.");
      }
    }

    // ---- sync -------------------------------------------------------------------------------------------------------
    function scheduleRetry() {
      clearT(retryHandle); retryHandle = null;
      if (!ops.some((o) => o.state !== "conflict") && !lastError) return;
      const wait = Math.min(300, [10, 30, 60, 120][Math.min(retryStep, 3)] * (retryStep > 3 ? 2 : 1)) * 1000;
      retryStep++;
      retryHandle = setT(() => { sync("retry").catch(() => {}); }, wait);
    }

    // With automatic sync switched off, only the Sync button (reason "manual") and sign-out send or pull anything.
    let auto = true;
    const AUTO_REASONS = ["edit", "online", "visible", "retry", "poll", "start", "save", "review", "resolve"];
    function setAuto(on) { auto = on !== false; emit(); if (auto && isOnline() && getUser()) sync("online").catch(() => {}); }
    function sync(reason) {
      if (!auto && AUTO_REASONS.includes(reason)) return Promise.resolve(status());
      if (running) return running;
      running = (async () => {
        await Promise.resolve();   // let `running` be assigned before any early exit clears it
        emit();
        try {
          if (!isOnline()) { lastError = null; return null; }
          if (!getUser()) { lastError = "Sign in to sync."; return null; }
          lastError = null;
          const pushError = await push();
          await pull();
          if (pushError) throw pushError;
          const open = ops.filter((o) => o.state !== "conflict").length, held = ops.filter((o) => o.state === "conflict").length;
          if (!open && !held) { lastSyncedAt = now(); await store.kvSet("lastSyncedAt", lastSyncedAt); retryStep = 0; }
          else if (open) lastError = "Some changes could not be sent yet.";
        } catch (e) {
          lastError = isNetwork(e) && !e.code ? "Could not reach the server." : (e && e.message) || "Sync failed.";
        } finally {
          running = null; emit(); scheduleRetry();
        }
        return null;
      })().then(() => status());
      return running;
    }

    // A visit created from the website has no AC units yet. This adds one unit (service job) for each piece of
    // equipment the client has on file, so the technician can work on them. Online only; units already there are kept.
    async function addClientUnits(visitId) {
      if (!isOnline()) return { ok: false, message: "You are offline. Connect to the internet to load this client's equipment." };
      const sv = (await server()).visits.find((x) => x.id === visitId);
      const vr = await visitRow(visitId, "id,client_id,technician_id,visit_date");
      const v = vr.data || sv; if (!v?.client_id) return { ok: false, message: "This visit has no client, so there is no equipment to load." };
      const eq = await sb.from("equipment").select("id").eq("client_id", v.client_id).limit(500);
      if (eq.error) return { ok: false, message: "Could not read the client's equipment: " + eq.error.message };
      if (!eq.data?.length) return { ok: false, message: "This client has no equipment yet. Add it in Add/Delete first." };
      const have = await sb.from("service_jobs").select("equipment_id").eq("visit_id", visitId);
      if (have.error) return { ok: false, message: "Could not check this visit's units: " + have.error.message };
      const has = new Set((have.data || []).map((j) => j.equipment_id));
      const rows = eq.data.filter((e) => !has.has(e.id)).map((e) => ({ visit_id: visitId, equipment_id: e.id, client_id: v.client_id, technician_id: v.technician_id || null, visit_date: v.visit_date || null }));
      if (rows.length) { const ins = await sb.from("service_jobs").insert(rows); if (ins.error) return { ok: false, message: "Could not add the units: " + ins.error.message }; }
      await sync("units").catch(() => {});
      return { ok: true, added: rows.length };
    }
    // Put one saved unit on a visit. Only the link is created: the unit's saved details and its past service history stay as they are,
    // and this visit's findings, readings and work notes start empty on the new service_jobs row.
    async function addEquipmentToVisit(visitId, equipmentId) {
      if (!isOnline()) return { ok: false, message: "You are offline. Connect to the internet to add equipment." };
      const sv = (await server()).visits.find((x) => x.id === visitId);
      const vr = await visitRow(visitId, "id,client_id,technician_id,visit_date");
      const v = vr.data || sv; if (!v?.client_id) return { ok: false, message: "This visit has no client." };
      const eq = await sb.from("equipment").select("id,client_id").eq("id", equipmentId).limit(1);
      if (eq.error) return { ok: false, message: "Could not read the unit: " + eq.error.message };
      if (!eq.data?.length || eq.data[0].client_id !== v.client_id) return { ok: false, message: "That unit does not belong to this client." };
      const have = await sb.from("service_jobs").select("id").eq("visit_id", visitId).eq("equipment_id", equipmentId).limit(1);
      if (have.error) return { ok: false, message: "Could not check this visit's units: " + have.error.message };
      if (have.data?.length) return { ok: true, already: true };
      const ins = await sb.from("service_jobs").insert({ visit_id: visitId, equipment_id: equipmentId, client_id: v.client_id, technician_id: v.technician_id || null, visit_date: v.visit_date || null });
      if (ins.error) return { ok: false, message: "Could not add the unit: " + ins.error.message };
      await sync("units").catch(() => {});
      return { ok: true, added: true };
    }
    async function quoteSetup() { const s = await server(); return { prices: s.quotePrices || [], cfg: s.quoteCfg || null }; }
    async function init() {
      await loadOps();
      lastSyncedAt = (await store.kvGet("lastSyncedAt")) || null;
      emit();
      if (root.addEventListener) {
        root.addEventListener("online", () => { retryStep = 0; sync("online").catch(() => {}); emit(); });
        root.addEventListener("offline", emit);
        if (root.document) root.document.addEventListener("visibilitychange", () => { if (root.document.visibilityState === "visible" && isOnline()) sync("visible").catch(() => {}); });
      }
    }
    async function reset() { clearT(retryHandle); clearT(debounceHandle); ops = []; lastSyncedAt = null; lastError = null; await store.clearAll(); emit(); }

    return { addClientUnits, addEquipmentToVisit, setAuto, init, view, saveQuotation, quoteSetup, setLine, saveFindings, saveJobFindings, setJobDone, jobSaveState, startVisit, submitVisit, addPhoto, sync, status, onChange, conflicts, resolve, reset, loadOps, _ops: () => ops.slice(), _caps: () => caps, UNKNOWN, LOCKED };
  }

  const api = { create, UNKNOWN, LOCKED, FIELDS, JOB_FIELDS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.AirSync = api;
})(typeof window !== "undefined" ? window : globalThis);
