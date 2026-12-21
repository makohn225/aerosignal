"use strict";
/* p357: Departure climb check on the flight brief (December 21, 2026, scheduled competitive upgrade).
   Every IFR departure assumes a climb of at least 200 ft per nautical mile, and many obstacle departure
   procedures and SIDs publish more (for example 400 ft per nm to 3,000). The chart gives the gradient, but the
   airplane climbs in feet per minute, so pilots convert with the rate of climb table in the back of the
   terminal procedures book at a groundspeed they guess. Garmin Pilot and ForeFlight have this as a separate
   calculator; neither ties it to the day's winds, density altitude and the pilot's own aircraft on the brief.
   This panel, shown on civil IFR flights:
   1. The departure airport's takeoff minimums, obstacle departure procedure and SID charts from the FAA d TPP
      index (plates relay), each opening full size, with the SID named in the route marked.
   2. The pilot enters the climb gradient and the altitude it applies to from the chart (200 ft per nm, the
      standard, when the chart publishes none), the climb speed and the climb rate read from the POH for today's
      density altitude (shown) and weight. Speed and rate are remembered for the aircraft (S.dcAc[tail]);
      gradient and altitude are saved on the flight (flight.dclimb).
   3. Groundspeed in the climb from the climb speed as true airspeed (2 percent per 1,000 ft of density altitude
      at the middle of the climb, a rule of thumb) and the forecast wind at that altitude along the first leg
      (AeroWinds.windAt from p36). Then the climb rate needed, the airplane's own gradient, the distance and
      time to the altitude, and a verdict. A table converts the gradient at groundspeeds from 60 to 180 kt,
      like the FAA table, with the column nearest today's groundspeed marked.
   4. A line in the brief bottom line card (.bf-dc) only when the airplane cannot make the gradient, or has
      little margin.
   Public data only. Advisory; the disclaimer is bold and red. Hidden on military aircraft and missions (their
   performance data comes from restricted manuals and is not entered here).
   Panel position: after #daoPanel (p356), the end of the brief chain, falling back to #lostPanel, #iaPanel,
   #acPanel and #ltPanel (COORDINATION.md). Nothing else anchors to #daoPanel. A chip in the jump bar (#bfJump).
   Loads at the end of the list. */
(function () {
  const css = document.createElement("style");
  css.textContent = `
    #dcPanel .dc-v{font-size:14.5px;line-height:1.5;margin:4px 0 8px}
    #dcPanel .ok{color:#46e39b}#dcPanel .warn{color:#ffb648}#dcPanel .bad{color:#ff4d6a}
    #dcPanel .dc-blk{border-top:1px solid var(--line2,rgba(255,255,255,.1));padding:10px 0 4px}
    #dcPanel .dc-blk h3{font-size:14px;margin:0 0 6px}
    #dcPanel .dc-set{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:6px 0;align-items:end}
    #dcPanel .dc-set label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--ink2,#9fb0c8)}
    #dcPanel .dc-set input{min-height:36px;font:15px var(--mono,monospace);padding:0 8px;border-radius:8px;border:1px solid var(--line2,rgba(255,255,255,.25));background:transparent;color:inherit;width:100%;box-sizing:border-box}
    #dcPanel .dc-kpis{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
    #dcPanel .dc-kpi{border:1px solid var(--line2,rgba(255,255,255,.15));border-radius:10px;padding:6px 10px;min-width:120px;flex:1 1 120px}
    #dcPanel .dc-kpi .n{font:700 17px var(--mono,monospace)}
    #dcPanel .dc-kpi .t{font-size:12px;color:var(--ink2,#9fb0c8)}
    #dcPanel .dc-tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
    #dcPanel table{border-collapse:collapse;width:100%;min-width:300px;font:12.5px var(--mono,monospace);margin:4px 0 6px}
    #dcPanel th,#dcPanel td{padding:4px 6px;text-align:right;border-bottom:1px solid var(--line2,rgba(255,255,255,.07))}
    #dcPanel th:first-child,#dcPanel td:first-child{text-align:left}
    #dcPanel th{color:var(--ink2,#9fb0c8);font-weight:600;font-size:11px}
    #dcPanel .on{color:var(--amber,#ffb648);font-weight:700}
    #dcPanel .dc-ch{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0}
    #dcPanel .dc-ch button{min-height:34px}
    #dcPanel .dc-ch button.mark{border-color:var(--amber,#ffb648);color:var(--amber,#ffb648)}
    #dcPanel .disc{color:#ff4d6a;font-weight:700;font-size:12.5px;margin:10px 0 0}
    #bfBluf .bf-dc{margin:2px 0;font-size:13.5px;line-height:1.45}
    #bfBluf .bf-dc .bad{color:#ff4d6a;font-weight:700}#bfBluf .bf-dc .warn{color:#ffb648;font-weight:700}`;
  document.head.appendChild(css);

  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const up = (n) => Math.ceil(n).toLocaleString("en-US");
  const R = Math.PI / 180;
  const STD = 200;
  const SPEEDS = [60, 80, 100, 120, 140, 160, 180];
  const PROC = /^[A-Z]{3,6}\d[A-Z]?$/;
  const AWY = /^(V|J|T|Q|TK)\d{1,4}$/;
  const WORDS = ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"];

  const pos = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return isFinite(n) && n > 0 ? n : null; };
  // Altitude text to feet: 3000, 3,000 or hundreds (30)
  const feet = (v) => { const n = pos(v); return n == null ? null : n < 1000 && /^\d{2,3}$/.test(String(v).trim()) ? n * 100 : n; };

  // Pure math, exported for checks
  function calc(o) {
    // o: { grad, toAlt, elev, ias, roc, da, wind: {dir, spd} | null, crs }
    const grad = o.grad || STD;
    const field = o.elev || 0;
    const top = o.toAlt && o.toAlt > field ? o.toAlt : field + 1000;
    const midDa = (o.da != null ? o.da : field) + (top - field) / 2;
    const tas = o.ias ? o.ias * (1 + 0.02 * Math.max(0, midDa) / 1000) : null;
    const head = o.wind && o.wind.dir != null && o.crs != null ? o.wind.spd * Math.cos((o.wind.dir - o.crs) * R) : 0;
    const gs = tas ? Math.max(30, tas - head) : null;
    const need = gs ? (grad * gs) / 60 : null;
    const own = gs && o.roc ? (o.roc * 60) / gs : null;
    const dist = (top - field) / grad;
    const mins = o.roc ? (top - field) / o.roc : null;
    let state = null;
    if (need && o.roc) state = o.roc < need ? "bad" : o.roc < need * 1.2 ? "warn" : "ok";
    return { grad, top, field, midDa, tas, head, gs, need, own, dist, mins, state };
  }

  const cache = new Map();
  function cached(key, fn, ms = 36e5) {
    const c = cache.get(key);
    if (c && Date.now() - c.at < ms) return c.p;
    const p = Promise.resolve().then(fn);
    cache.set(key, { at: Date.now(), p });
    p.catch(() => cache.delete(key));
    return p;
  }

  function sidName(f, dep) {
    const toks = String(f.route || "").toUpperCase().replace(/[,;]/g, " ").split(/[\s.]+/).filter((t) => t && !/^(DCT|DIRECT)$/.test(t));
    if (toks[0] === dep) toks.shift();
    const t = toks[0];
    return t && PROC.test(t) && !AWY.test(t) ? t : null;
  }
  function sidMatch(chart, sid) {
    if (!sid) return false;
    const m = sid.match(/^([A-Z]+)(\d)/); if (!m) return false;
    const nm = String(chart.name || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ");
    return nm.includes(m[1]) && (nm.includes(WORDS[+m[2]]) || nm.includes(m[1] + m[2]) || nm.includes(m[1] + " " + m[2]));
  }

  async function build(f) {
    const pts = f.points || [];
    const d = pts[0], nx = pts.find((p, i) => i > 0 && (p.lat !== d.lat || p.lon !== d.lon));
    const dep = String(d.ident || "").toUpperCase();
    let p = null; try { p = profile(f); } catch {}
    const ac = ((S.dcAc || {})[f.tail || "_"]) || {};
    const dc = f.dclimb || {};
    const r = {
      f, dep, sid: sidName(f, dep),
      elev: d.elev || 0, da: p && p.daDep != null ? p.daDep : null,
      crs: nx ? course(d, nx) : null,
      grad: pos(dc.grad), toAlt: feet(dc.to), ias: pos(ac.ias), roc: pos(ac.roc),
    };
    r.windErr = false;
    try {
      if (window.AeroWinds && r.crs != null) {
        const W = await cached(`w|${f.date}|${f.time}`, () => AeroWinds.fetchWinds(f), 18e5);
        const top = r.toAlt && r.toAlt > r.elev ? r.toAlt : r.elev + 1000;
        if (W && W.stations && W.stations.length) r.wind = AeroWinds.windAt(W, { lat: d.lat, lon: d.lon }, Math.max(3000, (r.elev + top) / 2)) || null;
      }
    } catch { r.windErr = true; }
    try {
      const code = dep.length === 4 && dep[0] === "K" ? dep.slice(1) : dep;
      const pl = await cached(`p|${code}`, () => fnGet(`plates?apt=${encodeURIComponent(code)}`));
      r.plates = pl;
      r.charts = ((pl && pl.charts) || []).filter((c) => c.code === "MIN" || c.code === "ODP" || c.code === "DP");
    } catch { r.charts = null; }
    r.c = calc(r);
    return r;
  }

  function verdict(r) {
    const c = r.c;
    if (!c.need || !r.roc) return null;
    const g = `${up(c.grad)} ft per nm to ${up(c.top)} ft`;
    if (c.state === "bad") return { cls: "bad", text: `Climb short: ${g} needs ${up(c.need)} ft per min; your climb rate is ${up(r.roc)}` };
    if (c.state === "warn") return { cls: "warn", text: `Climb tight: ${g} needs ${up(c.need)} ft per min; you have ${up(r.roc)}` };
    return { cls: "ok", text: `Climb OK: ${g} needs ${up(c.need)} ft per min; you have ${up(r.roc)}` };
  }

  function bluf(page, r) {
    const card = page.querySelector("#bfBluf"); if (!card) return;
    const v = r ? verdict(r) : null;
    let el = card.querySelector(".bf-dc");
    if (!v || v.cls === "ok") { if (el) el.remove(); return; }
    const html = `Departure climb: <span class="${v.cls}">${h(v.text.replace(/^Climb (short|tight): /, ""))}</span>`;
    if (!el) { el = document.createElement("div"); el.className = "bf-dc"; const ref = card.querySelector(".bf-alt, .bf-wx"); if (ref) ref.after(el); else card.appendChild(el); }
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  function paint(sec, r) {
    const c = r.c, v = verdict(r);
    const w = r.wind;
    const windTxt = w && w.dir != null && r.crs != null
      ? `${String(Math.round(w.dir / 10) * 10 || 360).padStart(3, "0")} at ${up(w.spd)} kt forecast near ${up(Math.max(3000, (c.field + c.top) / 2))} ft: ${c.head >= 0 ? `${up(c.head)} kt headwind` : `${up(-c.head)} kt tailwind`} on the first leg (course ${String(Math.round(r.crs) || 360).padStart(3, "0")} true)`
      : r.windErr ? "Winds aloft did not load; groundspeed uses no wind" : "No winds aloft forecast for this time; groundspeed uses no wind";
    const near = c.gs ? SPEEDS.reduce((a, b) => (Math.abs(b - c.gs) < Math.abs(a - c.gs) ? b : a), SPEEDS[0]) : null;
    const grads = [...new Set([STD, c.grad])].sort((a, b) => a - b);
    const table = `<table><thead><tr><th>ft per nm</th>${SPEEDS.map((s) => `<th class="${s === near ? "on" : ""}">${s} kt</th>`).join("")}</tr></thead><tbody>${grads.map((g) => `<tr><td>${up(g)}${g === STD ? " standard" : " yours"}</td>${SPEEDS.map((s) => `<td class="${s === near ? "on" : ""}">${up((g * s) / 60)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    const charts = r.charts == null ? `<p class="small muted">The FAA chart index did not load. Check the departure procedures on the Plates page.</p>`
      : r.charts.length ? `<div class="dc-ch">${r.charts.map((ch, i) => `<button type="button" class="btn sec sm${sidMatch(ch, r.sid) ? " mark" : ""}" data-i="${i}">${h(ch.code === "MIN" ? "Takeoff minimums and ODP" : ch.name)}${sidMatch(ch, r.sid) ? " (in your route)" : ""}</button>`).join("")}</div>
         <div class="small muted">Read the climb gradient and the altitude it applies to from the takeoff minimums notes, the obstacle departure procedure or your SID.</div>`
      : `<p class="small muted">No takeoff minimums, obstacle departure procedure or SID published for ${h(r.dep)}${r.plates && r.plates.cycle ? ` in FAA cycle ${h(r.plates.cycle)}` : ""}. The standard 200 ft per nm applies unless ATC assigns otherwise.</p>`;
    const head = v ? `<span class="${v.cls}">${h(v.text)}</span>${v.cls === "bad" ? ". Plan a lighter load, a cooler time, a different runway or departure, or wait." : v.cls === "warn" ? ", less than 20 percent to spare." : "."}`
      : c.gs ? `At ${up(c.gs)} kt groundspeed, ${up(c.grad)} ft per nm needs <b>${up(c.need)} ft per min</b>. Enter your climb rate from the POH to check the airplane.`
      : `Enter your climb speed and climb rate from the POH to check ${h(r.dep)}'s departure climb.`;
    sec.innerHTML = `<h2>Departure climb</h2>
      <p class="dc-v">${head}</p>
      <div class="dc-blk"><h3>${h(r.dep)} departure charts</h3>${charts}</div>
      <div class="dc-blk"><h3>Your numbers</h3>
        <div class="dc-set">
          <label>Climb gradient, ft per nm<input id="dcGrad" inputmode="numeric" placeholder="200 standard" value="${h((r.f.dclimb || {}).grad || "")}"></label>
          <label>Up to altitude, ft MSL<input id="dcTo" inputmode="numeric" placeholder="${h(up(c.field + 1000))}" value="${h((r.f.dclimb || {}).to || "")}"></label>
          <label>Climb speed, KIAS (POH)<input id="dcIas" inputmode="numeric" placeholder="e.g. 80" value="${h(r.ias || "")}"></label>
          <label>Climb rate, ft per min (POH)<input id="dcRoc" inputmode="numeric" placeholder="e.g. 600" value="${h(r.roc || "")}"></label>
        </div>
        <div class="small muted">Read the climb rate from the POH climb chart for density altitude <b>${r.da != null ? `${up(r.da)} ft` : "at departure"}</b>, today's temperature and your takeoff weight. Speed and rate are kept for ${h(r.f.tail || "this aircraft")}.</div>
      </div>
      <div class="dc-blk"><h3>The climb</h3>
        <div class="dc-kpis">
          <div class="dc-kpi"><div class="n">${c.gs ? `${up(c.gs)} kt` : "?"}</div><div class="t">Groundspeed in the climb${c.tas ? `, ${up(c.tas)} kt true` : ""}</div></div>
          <div class="dc-kpi"><div class="n ${c.state || ""}">${c.need ? up(c.need) : "?"}</div><div class="t">ft per min needed</div></div>
          <div class="dc-kpi"><div class="n">${c.own ? up(c.own) : "?"}</div><div class="t">Your gradient, ft per nm</div></div>
          <div class="dc-kpi"><div class="n">${(Math.ceil(c.dist * 10) / 10).toLocaleString("en-US")} nm</div><div class="t">To ${up(c.top)} ft at the gradient${c.mins ? `, ${up(c.mins)} min at your rate` : ""}</div></div>
        </div>
        <div class="small muted">${h(windTxt)}. True airspeed adds 2 percent per 1,000 ft of density altitude.</div>
        <div class="dc-tw">${table}</div>
        <div class="small muted">Climb rate needed, ft per min. The column nearest your groundspeed is marked.</div>
      </div>
      <p class="disc">Advisory planning aid only. The published procedure, the POH and 14 CFR 91.175(f) and 91.103 govern; read the gradient and its altitude from the current chart.</p>`;
    sec.querySelectorAll(".dc-ch [data-i]").forEach((b) => (b.onclick = () => {
      const ch = r.charts[+b.dataset.i];
      if (window.AeroPlates && AeroPlates.view) AeroPlates.view(ch, (r.plates && r.plates.apt) || r.dep); else location.hash = "#/maps";
    }));
    const bind = (id, fn) => { const el = sec.querySelector(id); if (el) el.onchange = () => { fn(el.value.trim().replace(/[^\d.]/g, "")); save(); sec.dataset.k = ""; kick(); }; };
    const fl = (k) => (v) => { const f = currentFlight(); if (f) f.dclimb = { ...(f.dclimb || {}), [k]: v }; };
    const ac = (k) => (v) => { const f = currentFlight(); if (!f) return; S.dcAc = S.dcAc || {}; S.dcAc[f.tail || "_"] = { ...(S.dcAc[f.tail || "_"] || {}), [k]: v }; };
    bind("#dcGrad", fl("grad")); bind("#dcTo", fl("to")); bind("#dcIas", ac("ias")); bind("#dcRoc", ac("roc"));
  }

  let busy = false, t = 0, gen = 0;
  async function apply() {
    if (busy || !/^#\/brief(\/|$|\?)/.test(location.hash || "")) return;
    const page = document.querySelector("#view .page");
    let f = null; try { f = currentFlight(); } catch {}
    if (!page || !f || !page.querySelector(":scope > h1") || page.querySelector("#offSnap")) return;
    let mil = !!f.missionId;
    try { if (window.AeroMilFlight && AeroMilFlight.isMil(f.tail)) mil = true; } catch {}
    const show = !mil && (f.rules || "VFR") === "IFR" && (f.points || []).length >= 2;
    let sec = page.querySelector(":scope > #dcPanel");
    if (!show) { if (sec) sec.remove(); const j = page.querySelector('#bfJump [data-s="#dcPanel"]'); if (j) j.remove(); const b = page.querySelector("#bfBluf .bf-dc"); if (b) b.remove(); return; }
    busy = true;
    try {
      if (!sec) { sec = document.createElement("section"); sec.className = "panel"; sec.id = "dcPanel"; sec.dataset.k = ""; sec.innerHTML = `<h2>Departure climb</h2><p class="muted">Reading the departure charts and winds…</p>`; }
      const anchor = ["#daoPanel", "#lostPanel", "#iaPanel", "#acPanel", "#ltPanel", "#rpPanel", "#dpPanel"].map((s) => page.querySelector(":scope > " + s)).find(Boolean);
      if (anchor) { if (anchor.nextElementSibling !== sec) anchor.after(sec); } else if (!sec.isConnected) page.appendChild(sec);
      const j = page.querySelector("#bfJump");
      if (j && !j.querySelector('[data-s="#dcPanel"]')) {
        const a = document.createElement("a");
        a.href = "#"; a.dataset.s = "#dcPanel"; a.textContent = "Climb";
        a.onclick = (e) => { e.preventDefault(); const s = document.getElementById("dcPanel"); if (s) { if (!s.offsetParent && window.AeroQuickBrief) try { AeroQuickBrief.apply("full"); } catch (x) {} if (window.AeroPanels && s.classList.contains("pnl-min")) AeroPanels.setMin(s, false, true); s.style.scrollMarginTop = "84px"; s.scrollIntoView({ block: "start", behavior: "smooth" }); } };
        j.appendChild(a);
      }
      const key = `${f.id}|${f.route || ""}|${f.date}|${f.time}|${f.tail}|${f.wxText ? f.wxText.length : 0}|${JSON.stringify(f.dclimb || {})}|${JSON.stringify((S.dcAc || {})[f.tail || "_"] || {})}`;
      if (sec.dataset.k !== key) {
        sec.dataset.k = key;
        const my = ++gen;
        let r = null;
        try { r = await build(f); } catch (e) { console.error(e); }
        if (my !== gen) return;
        if (sec.isConnected) { if (r) paint(sec, r); else sec.innerHTML = `<h2>Departure climb</h2><p class="muted">The departure climb check could not load right now.</p>`; }
        sec._r = r;
      }
      bluf(page, sec._r);
    } catch (e) { console.error(e); }
    finally { setTimeout(() => (busy = false), 0); }
  }
  const kick = () => { clearTimeout(t); t = setTimeout(apply, 500); };
  new MutationObserver((list) => {
    if (busy) return;
    if (list.every((m) => m.target.closest && (m.target.closest("#dcPanel") || m.target.closest(".bf-dc")))) return;
    kick();
  }).observe(document.getElementById("view") || document.body, { childList: true, subtree: true });
  window.addEventListener("hashchange", kick);
  kick();
  window.AeroDepClimb = { calc, sidMatch };

  // Demo tour and narrated tutorial (Mario can ask for the new narration line to be recorded)
  try {
    if (typeof TOURS !== "undefined") {
      const st = TOURS.civil && TOURS.civil.steps;
      if (Array.isArray(st) && !st._p357) {
        st._p357 = true;
        const i = st.findIndex((s) => s[0] === "#/brief");
        if (i >= 0) st[i] = [st[i][0], st[i][1], `${st[i][2]} Departure climb turns the climb gradient on the departure chart into the feet per minute your airplane needs today.`, ...st[i].slice(3)];
      }
    }
  } catch {}
  try {
    const T = window.AeroTutorial && AeroTutorial.scripts;
    const sc = T && T.civil && T.civil.scenes;
    if (sc && !sc._p357) {
      sc._p357 = true;
      let at = sc.findIndex((s) => s.hash === "#/feedback");
      if (at < 0) at = sc.length - 1;
      sc.splice(at, 0, { hash: "#/brief", sel: "#dcPanel, #bfBluf", wait: "#bfBluf", text: "On an IFR flight, Departure climb opens the takeoff minimums and departure charts for your airport. Enter the climb gradient from the chart and your climb speed and rate from the POH, and it works out the feet per minute you need with today's winds and density altitude, and whether your airplane can make it." });
    }
  } catch (e) { console.error(e); }
})();
