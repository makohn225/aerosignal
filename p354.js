"use strict";
/* p354: Alternate on the Fly screen (November 30, 2026, scheduled competitive upgrade).
   ForeFlight 18.9 added planned alternates to its active navlog with diversion options in flight. AeroSignal
   let the pilot enter an alternate in the brief (p353, flight.alternate) but the Fly screen never showed it.
   This module adds an Alternate card (#alFly) to the Fly screen when the flight has an alternate:
   - in flight: distance, magnetic bearing and time direct to the alternate from the GPS position, and the
     distance and time to it by way of the destination (the rest of the route, then destination to alternate);
   - fuel estimate on arrival at the alternate by way of the destination, from the same nav log numbers the
     Fly screen already uses (start fuel, taxi allowance, burn), compared with the reserve (45 minutes IFR or
     at night, 30 minutes day VFR, 14 CFR 91.151 and 91.167): caution within 15 minutes of the reserve,
     warning below it;
   - the alternate's latest METAR flight category and the report, refreshed every 10 minutes while there is
     a signal;
   - before takeoff (no GPS yet): the planned distance destination to alternate and fuel at the alternate.
   The card turns to "attention" within 30 nm of the destination or when the fuel is short, so p264 shows it
   even when the pilot did not choose it. It is registered as a Fly screen card (p264 CARDS) so it can be
   picked under Customize; p264 defaults put it in place of the descent cue for pilots who fly IFR most (small
   noted edit to p264). Hidden on military flights (service rules govern there). Situational awareness only.
   Nothing is stored or sent except the public weather and point lookups. Loads at the end of the list. */
(function () {
  const css = document.createElement("style");
  css.textContent = `
    #alFly{border:2px solid var(--line2,rgba(255,255,255,.18));border-radius:14px;padding:10px 14px;margin:0 0 14px;font-size:15px;line-height:1.45}
    #alFly.now{border-color:#3DE0FF;background:rgba(61,224,255,.08)}
    #alFly.warn{border-color:#e0a100;background:rgba(224,161,0,.12)}
    #alFly.bad{border-color:#ff4d6a;background:rgba(255,77,106,.12)}
    #alFly .al-h{font-weight:700;font-size:13px;letter-spacing:.5px;text-transform:uppercase;opacity:.85;margin-bottom:2px}
    #alFly .al-n{font:700 24px var(--mono,monospace);font-variant-numeric:tabular-nums}
    #alFly .al-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:4px 14px;margin:4px 0}
    #alFly .al-g small{display:block;font-size:11px;letter-spacing:.5px;text-transform:uppercase;color:var(--ink2,#9db2ce)}
    #alFly .al-g b{font:700 16px var(--mono,monospace)}
    #alFly .al-wx{font:12.5px var(--mono,monospace);overflow-wrap:anywhere;margin-top:4px}
    #alFly .c-VFR{color:#46e39b}#alFly .c-MVFR{color:#4da3ff}#alFly .c-IFR{color:#ff4d6a}#alFly .c-LIFR{color:#e05cff}`;
  document.head.appendChild(css);

  const R = Math.PI / 180, NM = 3440.065;
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (v == null || v === "" || isNaN(+v) ? null : +v);
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const clean = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const hm = (hrs) => { if (!isFinite(hrs) || hrs < 0) return "--:--"; const m = Math.round(hrs * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
  const deg = (d) => String(Math.round(d) % 360 || 360).padStart(3, "0") + "°";
  function dist(a, b) {
    if (window.AeroFly && AeroFly.dist) return AeroFly.dist(a, b);
    const p1 = a.lat * R, p2 = b.lat * R, dp = p2 - p1, dl = (b.lon - a.lon) * R;
    const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * NM * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function brg(a, b) {
    if (window.AeroFly && AeroFly.brg) return AeroFly.brg(a, b);
    const p1 = a.lat * R, p2 = b.lat * R, dl = (b.lon - a.lon) * R;
    return (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / R + 360) % 360;
  }
  const mag = (t, at) => { try { return window.AeroMag ? AeroMag.magOf(t, at.lat, at.lon) : t; } catch (e) { return t; } };

  // Register as a Fly screen card (p264) so it can be chosen under Customize
  try { if (window.AeroFlyLayout && AeroFlyLayout.CARDS && !AeroFlyLayout.CARDS.alFly) AeroFlyLayout.CARDS.alFly = "Alternate"; } catch (e) {}

  // Where the alternate is, and its latest METAR. Kept for the session so a lost signal in flight keeps the card.
  const where = new Map(), wx = new Map();
  function locate(id, f) {
    const c = where.get(id);
    if (c && (c.p || c.v)) return c.v || null;
    const own = ((f && f.points) || []).find((p) => clean(p.ident) === id && isFinite(p.lat));
    if (own) { where.set(id, { v: { lat: +own.lat, lon: +own.lon } }); return where.get(id).v; }
    const e = { p: null, v: null };
    where.set(id, e);
    e.p = Promise.resolve().then(() => rpc("resolve_points", { tokens: [id] })).then((r) => {
      const a = (r || []).find((x) => String(x.token || "").toUpperCase() === id && x.lat != null) || (r || []).find((x) => x.lat != null);
      e.v = a ? { lat: +a.lat, lon: +a.lon } : null; e.p = null; if (!e.v) where.delete(id); draw();
    }).catch(() => { where.delete(id); });
    return null;
  }
  function metar(id) {
    const c = wx.get(id);
    if (c && Date.now() - c.at < 6e5) return c.v;
    if (c && c.busy) return c.v;
    if (navigator.onLine === false) return c ? c.v : null;
    const e = { at: c ? c.at : 0, v: c ? c.v : null, busy: true };
    wx.set(id, e);
    Promise.resolve().then(() => fnGet(`wx?ids=${encodeURIComponent(id)}`)).then((j) => {
      const list = (j && j.metar) || [], m = list.find((x) => x.station === id) || list[0];
      let v = null;
      if (m && m.raw) { try { v = typeof parseMetar === "function" ? parseMetar(String(m.raw), new Date()) : null; } catch (er) {} v = v || { raw: String(m.raw) }; }
      e.v = v; e.at = Date.now(); e.busy = false; draw();
    }).catch(() => { e.busy = false; e.at = Date.now() - 5e5; });
    return e.v;
  }

  function fuelInfo(f) {
    const o = f.nl || {}, wb = ((S.profiles || {})[f.tail] || {}).wb || {};
    return { fuel: num(o.fuel) ?? num((f.wb || {}).fuel), gph: num(o.gph) ?? num(wb.gph), taxi: num(o.taxi) ?? 1 };
  }
  function military(f) {
    try { if (window.AeroMilFlight && AeroMilFlight.isMil(f.tail)) return true; } catch (e) {}
    return !!(f && f.missionId);
  }

  // Pure calculation, also used by tests: what the card says for a flight, alternate location and GPS position
  function compute(f, altP, pos, opt) {
    const o = opt || {};
    const pts = ((f && f.points) || []).filter((x) => x.ident && isFinite(x.lat) && isFinite(x.lon));
    if (pts.length < 2 || !altP) return null;
    const dest = pts[pts.length - 1];
    const tas = num(o.tas) || 120;
    const destAlt = dist(dest, altP);
    const fi = fuelInfo(f);
    const r = { dest: dest.ident, destAlt, tas, live: !!pos, resMin: o.resMin || 45 };
    if (pos) {
      const ni = Math.max(1, Math.min(pts.length - 1, o.ni || 1));
      let toDest = dist(pos, pts[ni]);
      for (let i = ni; i < pts.length - 1; i++) toDest += dist(pts[i], pts[i + 1]);
      const gs = pos.kt > 25 ? pos.kt : tas;
      r.toDest = toDest; r.gs = gs;
      r.direct = dist(pos, altP); r.dirBrg = mag(brg(pos, altP), pos); r.dirHrs = r.direct / gs;
      r.via = toDest + destAlt; r.viaHrs = r.via / gs;
      if (fi.fuel != null && fi.gph) {
        const flown = o.t0 ? (Date.now() - o.t0) / 36e5 : 0;
        const now = fi.fuel - (fi.taxi || 0) - fi.gph * flown;
        r.fuelAlt = now - fi.gph * r.viaHrs;
        r.fuelDirect = now - fi.gph * r.dirHrs;
      }
    } else {
      let route = 0; for (let i = 1; i < pts.length; i++) route += dist(pts[i - 1], pts[i]);
      r.via = route + destAlt; r.viaHrs = r.via / tas;
      if (fi.fuel != null && fi.gph) r.fuelAlt = fi.fuel - (fi.taxi || 0) - fi.gph * r.viaHrs;
    }
    if (r.fuelAlt != null && fi.gph) r.minAlt = (r.fuelAlt / fi.gph) * 60;
    r.gph = fi.gph;
    r.state = r.minAlt == null ? "" : r.minAlt < r.resMin ? "bad" : r.minAlt < r.resMin + 15 ? "warn" : "";
    if (!r.state && pos && r.toDest <= 30) r.state = "now";
    return r;
  }

  function draw() {
    if (!/^#\/fly(\/|$|\?)/.test(location.hash || "")) return;
    const page = document.querySelector("#view .page.fly"); if (!page) return;
    let el = page.querySelector("#alFly");
    let f = null; try { f = currentFlight(); } catch (e) {}
    const id = clean(f && f.alternate);
    if (!f || !id || military(f) || !page.querySelector("#flOut")) { if (el) el.remove(); return; }
    const altP = locate(id, f);
    if (!altP) { if (el) el.remove(); return; }
    const fs = window.AeroFly && AeroFly.state;
    const live = fs && fs.watch != null && fs.pos && !(fs.coarse && !(fs.pos.kt > 0)) ? fs.pos : null;
    let p = null; try { p = profile(f); } catch (e) {}
    const tas = (p && p.ac && p.ac.tas) || 120;
    const resMin = f.rules === "IFR" || (p && p.nightArr) ? 45 : 30;
    const r = compute(f, altP, live, { tas, resMin, ni: fs && fs.ni, t0: fs && fs.t0 });
    if (!r) { if (el) el.remove(); return; }
    const m = metar(id);
    const cell = (k, v, s) => `<div><small>${h(k)}</small><b>${h(v)}</b>${s ? ` <span class="small muted">${h(s)}</span>` : ""}</div>`;
    let html = `<div class="al-h">Alternate ${h(id)}</div>`;
    if (r.live) {
      html += `<span class="al-n">${r.direct.toFixed(1)} nm</span> direct, ${deg(r.dirBrg)}M, ${hm(r.dirHrs)}`
        + `<div class="al-g">${cell(`By way of ${r.dest}`, `${fmt(r.via)} nm`, hm(r.viaHrs))}`
        + (r.fuelAlt != null ? cell("Fuel at alternate", `${Math.max(0, r.fuelAlt).toFixed(1)} gal`, `about ${fmt(Math.max(0, Math.floor(r.minAlt)))} min`) : cell("Fuel at alternate", "--", "set start fuel and burn in the nav log"))
        + `</div>`;
    } else {
      html += `<span class="al-n">${fmt(r.destAlt)} nm</span> from ${h(r.dest)}, about ${fmt(Math.ceil((r.destAlt / r.tas) * 60))} min at ${fmt(r.tas)} kt`
        + `<div class="al-g">${cell("Planned trip to alternate", `${fmt(r.via)} nm`, hm(r.viaHrs))}`
        + (r.fuelAlt != null ? cell("Planned fuel at alternate", `${Math.max(0, r.fuelAlt).toFixed(1)} gal`, `about ${fmt(Math.max(0, Math.floor(r.minAlt)))} min`) : cell("Fuel at alternate", "--", "set start fuel and burn in the nav log"))
        + `</div>`;
    }
    if (r.state === "bad") html += `<div><b>Below the ${r.resMin} minute reserve at the alternate.</b> Decide early: land sooner or divert now.</div>`;
    else if (r.state === "warn") html += `<div><b>Close to the ${r.resMin} minute reserve</b> at the alternate.</div>`;
    if (m && m.raw) html += `<div class="al-wx">${m.cat ? `<b class="c-${h(m.cat)}">${h(m.cat)}</b> ` : ""}${h(String(m.raw).replace(/^(METAR|SPECI)\s+/, ""))}</div>`;
    html += `<div class="small muted">Estimate from the nav log fuel and burn${r.live ? " and GPS groundspeed" : ` at ${fmt(r.tas)} kt, no climb or wind`}. Situational awareness only.</div>`;
    if (!el) {
      el = document.createElement("div"); el.id = "alFly";
      const a = page.querySelector("#flCards") || page.querySelector("h1");
      if (a && a.id === "flCards") a.appendChild(el); else if (a) a.after(el); else page.prepend(el);
    }
    if (el.className !== r.state) el.className = r.state;
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  let t = 0;
  new MutationObserver((list) => {
    if (!/^#\/fly(\/|$|\?)/.test(location.hash || "")) return;
    if (list.every((x) => x.target.closest && x.target.closest("#alFly,#flCust,#flMore"))) return;
    clearTimeout(t); t = setTimeout(() => { try { draw(); } catch (e) { console.error(e); } }, 60);
  }).observe(document.getElementById("view") || document.body, { childList: true, subtree: true });
  setInterval(() => { try { draw(); } catch (e) { console.error(e); } }, 3000);
  window.addEventListener("hashchange", () => setTimeout(() => { try { draw(); } catch (e) {} }, 80));

  // Look the alternate up while the brief is open, so the card has it on the Fly screen even without a signal
  setInterval(() => {
    if (!/^#\/brief/.test(location.hash || "")) return;
    try { const f = currentFlight(), id = clean(f && f.alternate); if (id && !military(f)) { locate(id, f); metar(id); } } catch (e) {}
  }, 5000);

  window.AeroFlyAlternate = { compute, draw };

  // What's new, demo tour and narrated tutorial (Mario can ask for the new narration line to be recorded)
  try { if (window.AeroWhatsNew && Array.isArray(AeroWhatsNew.ITEMS) && !AeroWhatsNew.ITEMS._p354) { AeroWhatsNew.ITEMS._p354 = true; AeroWhatsNew.ITEMS.unshift(["#/fly", "Your alternate on the Fly screen", "Set an alternate in the brief and the Fly screen shows the distance, bearing and time to it, the fuel you would land with there, and its latest weather."]); } } catch (e) {}
  try {
    if (typeof TOURS !== "undefined") {
      const st = TOURS.civil && TOURS.civil.steps;
      if (Array.isArray(st) && !st._p354) {
        st._p354 = true;
        const i = st.findIndex((s) => s[0] === "#/brief");
        if (i >= 0) st[i] = [st[i][0], st[i][1], `${st[i][2]} The alternate you enter here also shows on the Fly screen, with the fuel you would land with there.`, ...st[i].slice(3)];
      }
    }
  } catch (e) {}
  try {
    const T = window.AeroTutorial && AeroTutorial.scripts;
    const sc = T && T.civil && T.civil.scenes;
    if (sc && !sc._p354) {
      sc._p354 = true;
      let at = sc.findIndex((x) => x.hash === "#/feedback");
      if (at < 0) at = sc.length;
      sc.splice(at, 0, { hash: "#/fly", sel: "#alFly, #flOut", wait: "#flOut", text: "When your flight has an alternate, the Fly screen shows it too: the distance, bearing and time direct to it, the trip by way of your destination, the fuel you would land with there against your reserve, and its latest weather." });
    }
  } catch (e) { console.error(e); }
})();
