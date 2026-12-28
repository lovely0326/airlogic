/* AirLogic: read the measurements out of a Fieldpiece Job Link / MeasureQuick report PDF.
 *
 * Two parts:
 *   AirPdf.read(arrayBuffer)  -> loads PDF.js (vendor/, only when a PDF is attached) and returns what the report says.
 *   AirPdf.plan(set, opts)    -> decides, for one measurement set, what may be written into the reading form.
 *
 * Rules (from the brief): fill only empty fields; never overwrite what the technician typed (a different value is a
 * conflict to review); a dash, a blank or 0.0 is "not recorded", never zero; targets stay targets; units are converted
 * only where the conversion is exact; anything else is listed, not guessed.
 */
(function () {
  "use strict";
  const BASE = (document.currentScript && document.currentScript.src) ? new URL(".", document.currentScript.src).href : new URL("./", location.href).href;

  // ---- Which report line goes to which reading (keys are the checklist keys of the Fieldpiece sections) ----
  // kind: what the number is, so only exact unit conversions are made.
  const FIELDS = [
    ["air", "k22", "temp", "Return Air Dry Bulb"], ["air", "k23", "temp", "Supply Air Dry Bulb"],
    ["air", "k24", "temp", "Target Evaporator Exit Temp", "Target Evaporator Exit Temperature", "Target Evaporator Exit Dry Bulb", "Target Evaporator Exit"],
    ["air", "k25", "temp", "Return Air Wet Bulb"], ["air", "k26", "temp", "Supply Air Wet Bulb"],
    ["air", "k27", "rh", "Return RH%", "Return RH", "Return Relative Humidity"], ["air", "k28", "rh", "Supply RH%", "Supply RH", "Supply Relative Humidity"],
    ["air", "k29", "temp", "Return Dew Point"], ["air", "k30", "temp", "Supply Dew Point"],
    ["air", "k31", "enth", "Return Enthalpy"], ["air", "k32", "enth", "Supply Enthalpy"],
    ["air", "k33", "flow", "Cooling Airflow"], ["air", "k34", "cap", "Cooling System Capacity"],
    ["air", "k35", "flow", "Heating Airflow"], ["air", "k36", "cap", "Heating System Capacity"],
    ["air", "k37", "delta", "T1-T2", "Delta T (T1-T2)", "Delta T", "ΔT", "T1 - T2"],
    ["ref", "k38", "text", "Refrigerant Type"],
    ["ref", "k39", "temp", "Outdoor Dry Bulb Temperature", "Outdoor Dry Bulb Temp", "Outdoor Dry Bulb"],
    ["ref", "k40", "press", "Suction Line Pressure"], ["ref", "k41", "press", "Liquid Line Pressure"],
    ["ref", "k42", "temp", "Vapor Saturation Temp", "Vapor Saturation Temperature"], ["ref", "k43", "temp", "Liquid Saturation Temp", "Liquid Saturation Temperature"],
    ["ref", "k44", "temp", "Suction Line Temperature", "Suction Line Temp"], ["ref", "k45", "temp", "Liquid Line Temperature", "Liquid Line Temp"],
    ["ref", "k46", "delta", "Target Superheat"], ["ref", "k47", "delta", "Actual Superheat"],
    ["ref", "k48", "delta", "Target Subcooling"], ["ref", "k49", "delta", "Actual Subcooling"],
    ["man", "k50", "press", "P1"], ["man", "k51", "press", "P2"], ["man", "k52", "press", "P1-P2", "P1 - P2", "P1−P2"],
  ].map((r) => ({ col: r[0], key: r[1], kind: r[2], label: r[3], aliases: r.slice(3) }));
  const SECTION_RE = /^(Air Side|Refrigerant Side|Manometer Pressure)\s*(\d+)?$/i;
  const COL_OF = (name) => (/^air/i.test(name) ? "air" : /^refrig/i.test(name) ? "ref" : "man");
  const norm = (s) => String(s).toLowerCase().replace(/[\s\u00a0]+/g, "").replace(/[−–—]/g, "-");
  const N_ALIAS = new Map();   // "col|normalised alias" -> field
  FIELDS.forEach((f) => f.aliases.forEach((a) => N_ALIAS.set(f.col + "|" + norm(a), f)));

  // ---- Exact unit conversions to the unit the reading form uses ----
  const U = (s) => String(s || "").toLowerCase().replace(/[\s\u00a0]/g, "").replace("º", "°").replace("³", "3");
  function toFormUnit(kind, num, unit) {
    const u = U(unit), r1 = (v) => Math.round(v * 10) / 10;
    const same = (v) => ({ ok: true, num: v, converted: false });
    const conv = (v) => ({ ok: true, num: r1(v), converted: true });
    const no = (why) => ({ ok: false, why });
    switch (kind) {
      case "text": return same(num);
      case "rh": return u === "%" || u === "%rh" ? same(num) : no("unit " + (unit || "missing") + " is not a percentage");
      case "temp":
        if (u === "°c" || u === "c") return same(num);
        if (u === "°f" || u === "f") return conv((num - 32) * 5 / 9);
        return no("unit " + (unit || "missing") + " is not °C or °F");
      case "delta":   // a temperature difference: no offset when converting
        if (u === "°c" || u === "c" || u === "k") return same(num);
        if (u === "°f" || u === "f") return conv(num * 5 / 9);
        return no("unit " + (unit || "missing") + " is not °C, K or °F");
      case "enth":
        if (u === "btu/lbm" || u === "btu/lb") return same(num);
        if (u === "kj/kg") return conv(num / 2.326);
        return no("unit " + (unit || "missing") + " is not Btu/lb or kJ/kg");
      case "flow":
        if (u === "cfm" || u === "ft3/min") return same(num);
        if (u === "m3/h" || u === "m3/hr") return conv(num * 0.588578);
        if (u === "l/s") return conv(num * 2.118880);
        if (u === "m3/s") return conv(num * 2118.88);
        return no("unit " + (unit || "missing") + " cannot be turned into CFM without the duct size");
      case "cap":
        if (u === "btu/h" || u === "btu/hr" || u === "btuh" || u === "btu") return same(num);
        if (u === "kw") return conv(num * 3412.14);
        if (u === "ton" || u === "tons" || u === "tr") return conv(num * 12000);
        return no("unit " + (unit || "missing") + " is not BTU/h, kW or tons");
      case "press":
        if (u === "psi" || u === "psig") return same(num);
        if (u === "kpa") return conv(num / 6.894757);
        if (u === "bar") return conv(num * 14.50377);
        if (u === "mpa") return conv(num * 145.0377);
        return no("unit " + (unit || "missing") + " is not psi, kPa or bar (gauge)");
    }
    return no("unknown reading type");
  }

  // ---- Read one report value cell: "29.4 °C", "-", "", "R-22" ----
  function cellValue(tokens, field) {
    const t = tokens.join(" ").replace(/\s+/g, " ").trim();
    if (!t) return { empty: "blank" };
    if (/^[-–—]+$/.test(t) || /^(n\/?a|--+|null)$/i.test(t)) return { empty: "dash" };
    if (field.kind === "text") { const x = t.replace(/\s+/g, "").toUpperCase(); return { text: /^R-?\d/.test(x) ? "R-" + x.replace(/^R-?/, "") : x }; }
    const m = /^([-+]?\d+(?:[.,]\d+)?)\s*(.*)$/.exec(t);
    if (!m) return { weird: t };
    return { raw: m[1].replace(",", "."), num: Number(m[1].replace(",", ".")), unit: m[2].replace(/\s+/g, "") };
  }

  // ---- Positioned text of the report -> what it says ----
  // pages: [{ items: [{ str, x, y }] }] (PDF coordinates: y grows upwards)
  function parsePages(pages) {
    const sets = new Map(), out = { sets: [], notes: "", diagnostics: [], rawLines: 0 };
    const getSet = (n) => { if (!sets.has(n)) sets.set(n, { n, measured: {}, values: {}, skipped: [], extra: [] }); return sets.get(n); };
    const rowsOf = (items, tol) => {   // text items -> rows, top to bottom, left to right
      const s = items.slice().sort((a, b) => b.y - a.y || a.x - b.x), rows = [];
      s.forEach((it) => { const r = rows.find((q) => Math.abs(q.y - it.y) <= tol); if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] }); });
      rows.forEach((r) => r.items.sort((a, b) => a.x - b.x)); return rows;
    };
    // join pieces of one row; a split letter pair ("fl" + "ow") has no gap, so it gets no space
    const joinRow = (r) => { let t = "", prev = null; r.items.forEach((i) => { const s = String(i.str); if (prev && i.w != null && prev.w != null && i.x - (prev.x + prev.w) < 0.8) t += s.replace(/^\s+/, ""); else t += (t ? " " : "") + s.trim(); prev = i; }); return t.replace(/\s+/g, " ").trim(); };
    pages.forEach((pg) => {
      const items = (pg.items || []).filter((i) => String(i.str).trim());
      out.rawLines += items.length;
      // headers of the measurement columns on this page
      const heads = rowsOf(items, 1.5).flatMap((r) => {
        // a header can be split in two items ("Air Side", "1"): try the whole row, then each item
        const hs = []; r.items.forEach((it, idx) => { const t = it.str.trim(); let m = SECTION_RE.exec(t); let n = m && m[2];
          if (!m) { const nx = r.items[idx + 1]; if (nx && /^(Air Side|Refrigerant Side|Manometer Pressure)$/i.test(t) && /^\d+$/.test(nx.str.trim())) { m = SECTION_RE.exec(t); n = nx.str.trim(); } }
          if (m) hs.push({ col: COL_OF(m[1]), n: Number(n || 1), x: it.x, y: it.y }); });
        return hs;
      });
      const textRows = rowsOf(items, 3.5);
      // ---- page 1: Diagnostics ----
      const di = textRows.findIndex((r) => norm(joinRow(r)) === "diagnostics");
      if (di >= 0) {
        const lines = []; for (let i = di + 1; i < textRows.length; i++) { const t = joinRow(textRows[i]); if (/^fieldpiece instruments/i.test(t)) break; if (t) lines.push(t); }
        let cur = null;
        lines.forEach((t, i) => {
          const short = t.length < 70 && !/[.:]$/.test(t), prevEnds = i === 0 || /[.]$/.test(lines[i - 1]);
          if (short && prevEnds && lines[i + 1] && lines[i + 1].length >= 40) { cur = { title: t, text: "" }; out.diagnostics.push(cur); }
          else if (cur) cur.text = (cur.text ? cur.text + " " : "") + t;
          else { cur = { title: "", text: t }; out.diagnostics.push(cur); }
        });
      }
      if (!heads.length) return;
      // ---- Notes: the lines under the "Notes" heading (it sits below the measurement table) up to the page footer ----
      let notesY = null;
      const ni = textRows.findIndex((r) => norm(joinRow(r)) === "notes");
      if (ni >= 0) {
        notesY = textRows[ni].y; const body = [];
        for (let i = ni + 1; i < textRows.length; i++) { const t = joinRow(textRows[i]); if (/^fieldpiece instruments/i.test(t)) break; if (t) body.push(t); }
        const t = body.join(" ").replace(/\s+/g, " ").trim(); if (t) out.notes = out.notes ? out.notes + " " + t : t;
      }
      // ---- measurement rows ----
      const colStarts = heads.map((h) => h.x);
      const owner = (it) => {   // the header this item sits under: same column (nearest header to its left), closest above
        const cands = heads.filter((h) => h.x <= it.x + 2 && h.y >= it.y - 3); if (!cands.length) return null;
        const colX = cands.reduce((m, h) => Math.max(m, h.x), -1e9), inCol = cands.filter((h) => Math.abs(h.x - colX) <= 3);
        return inCol.reduce((b, h) => (!b || h.y < b.y ? h : b), null);
      };
      const byHead = new Map(); items.forEach((it) => { if (notesY != null && it.y <= notesY + 4) return; const h = owner(it); if (!h) return; if (heads.some((q) => q === h && Math.abs(q.x - it.x) < 0.5 && Math.abs(q.y - it.y) < 0.5)) return; if (!byHead.has(h)) byHead.set(h, []); byHead.get(h).push(it); });
      byHead.forEach((its, h) => {
        const set = getSet(h.n);
        // anchor rows on the items that start at the column's left edge (labels); values hang up to ~3pt lower
        const anchors = its.filter((i) => Math.abs(i.x - h.x) <= 1.5).sort((a, b) => b.y - a.y);
        const rows = anchors.map((a) => ({ y: a.y, items: [] }));
        its.forEach((it) => { let best = null, bd = 99; rows.forEach((r) => { const d = it.y <= r.y + 1 ? r.y - it.y : 99; if (d < bd) { bd = d; best = r; } }); if (best && bd <= 6) best.items.push(it); });
        rows.forEach((r) => {
          r.items.sort((a, b) => a.x - b.x);
          const toks = r.items.map((i) => i.str.trim()).filter(Boolean); if (!toks.length) return;
          // label = the shortest run of leading items that spells a known label; the rest is the value
          let acc = "", hit = null, k = 0;
          for (let i = 0; i < toks.length; i++) { acc += norm(toks[i]); const f = N_ALIAS.get(h.col + "|" + acc); if (f) { hit = f; k = i + 1; } }
          const label = toks.slice(0, k || 1).join(" ");
          if (/^(date|time)$/i.test(toks[0])) { const v = toks.slice(1).join(" ").trim(); if (v) set.measured[/^date/i.test(toks[0]) ? "date" : "time"] = v; return; }
          if (hit) {
            const cv = cellValue(toks.slice(k), hit);
            if (cv.empty) set.skipped.push({ key: hit.key, label: hit.label, why: cv.empty === "dash" ? "Dash in the report (not measured)" : "Blank in the report" });
            else if (cv.weird) set.skipped.push({ key: hit.key, label: hit.label, why: "Could not read \"" + cv.weird + "\"" });
            else if (!set.values[hit.key]) set.values[hit.key] = Object.assign({ key: hit.key, label: hit.label, kind: hit.kind }, cv);
          } else {
            // not one of the form's readings: keep it so it can be listed (never written anywhere)
            let j = toks.findIndex((t, i) => i > 0 && (/^[-+]?\d/.test(t) || /^[-–—]$/.test(t)));
            if (j < 0) j = toks.length;
            const v = toks.slice(j).join(" ").trim();
            if (toks.slice(0, j).join(" ") && v && !/^[-–—]+$/.test(v)) set.extra.push({ label: toks.slice(0, j).join(" "), value: v });
          }
        });
      });
    });
    out.sets = [...sets.values()].sort((a, b) => a.n - b.n);
    out.notes = out.notes.trim();
    // readings the technician wrote into the notes, e.g. "Air Flow - 4.3m/s, Amp.-3.0": listed, never written (which unit / which step is not stated)
    out.fromNotes = [];
    if (out.notes) {
      const af = /air\s*flow\s*[-:=]?\s*(\d+(?:\.\d+)?)\s*(m\/s|cfm|fpm|m3\/h)/i.exec(out.notes); if (af) out.fromNotes.push({ label: "Air flow", value: af[1] + " " + af[2] });
      const am = /\bamps?\b\.?\s*[-:=]?\s*(\d+(?:\.\d+)?)\s*(a|amps?)?\b/i.exec(out.notes); if (am) out.fromNotes.push({ label: "Amp draw", value: am[1] + " A" });
    }
    return out;
  }

  // ---- Decide what to do with one set against what is already on the form ----
  // opts.unit(key) -> unit label the form uses; opts.current(key) -> text now in that field ("" when empty)
  function plan(set, opts) {
    const res = { fill: [], same: [], conflict: [], skipped: set.skipped.slice(), review: [] };
    const num = (s) => { const m = /^\s*([-+]?\d+(?:[.,]\d+)?)/.exec(String(s || "")); return m ? Number(m[1].replace(",", ".")) : null; };
    Object.values(set.values).forEach((v) => {
      if (v.kind === "text") {
        const cur = String(opts.current(v.key) || "").trim().toUpperCase().replace(/\s+/g, "");
        if (!cur) res.fill.push({ key: v.key, label: v.label, value: v.text, show: v.text });
        else if (cur.replace(/-/g, "") === v.text.replace(/-/g, "")) res.same.push({ key: v.key, label: v.label });
        else res.conflict.push({ key: v.key, label: v.label, mine: opts.current(v.key), pdf: v.text, value: v.text, show: v.text });
        return;
      }
      if (v.num === 0) { res.skipped.push({ key: v.key, label: v.label, why: "0.0 in the report looks like a placeholder, left empty" }); return; }
      const c = toFormUnit(v.kind, v.num, v.unit);
      if (!c.ok) { res.review.push({ key: v.key, label: v.label, pdf: v.raw + (v.unit ? " " + v.unit : ""), why: c.why }); return; }
      const unit = opts.unit(v.key) || "", n = c.converted ? c.num : v.raw, shown = (c.converted ? String(c.num) : v.raw);
      const cur = String(opts.current(v.key) || "").trim();
      const item = { key: v.key, label: v.label, value: String(n).replace(",", "."), show: shown + (unit ? " " + unit : "") + (c.converted ? " (from " + v.raw + " " + v.unit + ")" : "") };
      if (!cur) res.fill.push(item);
      else { const cn = num(cur); if (cn != null && Math.abs(cn - Number(item.value)) < 0.05) res.same.push({ key: v.key, label: v.label }); else res.conflict.push(Object.assign({ mine: cur, pdf: item.show }, item)); }
    });
    return res;
  }

  // ---- Load PDF.js on first use and read the file ----
  let pdfjs = null;
  async function load() {
    if (pdfjs) return pdfjs;
    pdfjs = await import(BASE + "vendor/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = BASE + "vendor/pdf.worker.min.mjs";
    return pdfjs;
  }
  async function read(buffer) {
    const lib = await load();
    const doc = await lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      pages.push({ items: tc.items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) });
    }
    try { doc.destroy(); } catch (e) { /* nothing to free */ }
    const out = parsePages(pages);
    out.pages = doc.numPages; out.hasText = out.rawLines > 0;
    return out;
  }

  window.AirPdf = { read, parsePages, plan, toFormUnit, FIELDS };
})();
