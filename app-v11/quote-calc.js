// AirLogic quotation maths. One small pure function used by the phone (and copied unchanged into the website),
// so both always show the same total. It never reads or writes anything: numbers in, numbers out.
//
// Rules (from the "ALAS quotation prices" sheet; every number comes from Settings > Configuration, none is built in):
//   Retainer  : price per unit per month x units. Volume band discount by TOTAL units on the quotation.
//               Optional quarterly prepay discount. Site minimum per month applies if the total is lower.
//   One-time  : price x quantity. Optional flat discount % and minimum charge (both 0 unless set in Configuration).
//   Discounts are rounded to the "rounding step" so totals stay on round pesos.
(function (root) {
  "use strict";
  const n = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
  const r2 = (x) => Math.round((n(x) + Number.EPSILON) * 100) / 100;
  const step = (x, s) => { s = n(s) > 1 ? n(s) : 1; return s === 1 ? r2(x) : Math.round(x / s) * s; };

  // type: "one_time" | "retainer"; lines: [{ qty, unit_price }]; cfg: { bands:[{min_units,discount_pct}], retainer:{...}, one_time:{...} }
  function calc(type, lines, prepay, cfg) {
    cfg = cfg || {};
    const ls = (lines || []).map((l) => ({ qty: Math.max(0, Math.floor(n(l.qty))), unit_price: n(l.unit_price) }));
    const units = ls.reduce((a, l) => a + l.qty, 0);
    const subtotal = r2(ls.reduce((a, l) => a + l.qty * l.unit_price, 0));
    const has = ls.some((l) => l.qty > 0);
    let pct = 0, discount = 0, minAdjust = 0, minimum = 0, prepayAmt = 0, prepayPct = 0;
    if (type === "retainer") {
      const t = cfg.retainer || {}, bands = (cfg.bands || []).slice().sort((a, b) => n(a.min_units) - n(b.min_units));
      for (const b of bands) if (units >= n(b.min_units)) pct = n(b.discount_pct);
      discount = step(subtotal * pct / 100, t.rounding_step);
      if (prepay) { prepayPct = n(t.prepay_discount_pct); prepayAmt = step((subtotal - discount) * prepayPct / 100, t.rounding_step); }
      minimum = n(t.site_minimum);
    } else {
      const t = cfg.one_time || {};
      pct = n(t.discount_pct);
      discount = step(subtotal * pct / 100, t.rounding_step);
      minimum = n(t.minimum_charge);
    }
    const discountTotal = r2(discount + prepayAmt);
    let total = r2(subtotal - discountTotal);
    if (has && minimum > 0 && total < minimum) { minAdjust = r2(minimum - total); total = r2(minimum); }
    return { units, subtotal, discount_pct: pct, discount_amount: discountTotal, band_discount: r2(discount), prepay_discount: r2(prepayAmt), prepay_pct: prepayPct, minimum, minimum_adjust: minAdjust, total };
  }

  const peso = (x) => "₱" + n(x).toLocaleString("en-PH", { minimumFractionDigits: n(x) % 1 ? 2 : 0, maximumFractionDigits: 2 });

  const api = { calc, peso };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.QuoteCalc = api;
})(typeof window !== "undefined" ? window : globalThis);
