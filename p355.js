"use strict";
/* p355: Lost comms plan on the flight brief (December 7, 2026, scheduled competitive upgrade).
   ForeFlight, Garmin Pilot and FltPlan Go file and fly the IFR route, but none of them turns the route into a
   written two way radio failure plan. Instructors and the FAA (AIM 6-4-1, 14 CFR 91.185) ask IFR pilots to brief
   one before every flight, and checkride examiners ask for it. This panel, shown on civil IFR flights:
   1. Route: the AVEF order (assigned, vectored, expected, filed) with the filed route from the flight.
   2. Altitude for each part of the route: the highest of the last assigned altitude, the minimum altitude for
      the segment and the altitude ATC said to expect (once the expect time has passed). Airway MEAs come from
      the public airway table (airway RPC); direct legs, SIDs and STARs say where to find the minimum altitude
      instead of guessing one. The pilot enters the assigned altitude, the expected altitude and when to expect
      it, and an EFC if one was given (saved in flight.lcomm).
   3. Leaving the clearance limit: the time to begin descent or the approach, from the EFC or from the ETA on
      the filed ETE (local and Zulu), and the instrument approaches at the destination from the d TPP index.
   4. The standard steps: squawk 7600, VMC means land as soon as practicable, keep trying the last frequency,
      the next frequency and 121.5, and listen on the navaid voice.
   Public data only (airway RPC, plates relay). Advisory; the disclaimer is bold and red. Hidden on military
   aircraft and missions (service rules govern there).
   Panel position: after #iaPanel (p353, also shown only on civil IFR flights), the end of the brief chain,
   falling back to #acPanel and then #ltPanel (COORDINATION.md). Nothing else anchors to #iaPanel.
   A chip in the jump bar (#bfJump). Loads at the end of the list. */
(function () {
  const css = document.createElement("style");
  css.textContent = `
    #lostPanel .lo-v{font-size:14.5px;line-height:1.5;margin:4px 0 8px}
    #lostPanel .warn{color:#ffb648}
    #lostPanel .lo-blk{border-top:1px solid var(--line2,rgba(255,255,255,.1));padding:10px 0 4px}
    #lostPanel .lo-blk h3{font-size:14px;margin:0 0 6px}
    #lostPanel .lo-tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
    #lostPanel table{border-collapse:collapse;width:100%;min-width:300px;font:12.5px var(--mono,monospace);margin:4px 0 6px}
    #lostPanel th,#lostPanel td{padding:4px 6px;text-align:left;border-bottom:1px solid var(--line2,rgba(255,255,255,.07));vertical-align:top}
    #lostPanel th{color:var(--ink2,#9fb0c8);font-weight:600;font-size:11px}
    #lostPanel td.fly{font-weight:700;color:var(--amber,#ffb648)}
    #lostPanel .lo-set{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:6px 0;align-items:end}
    #lostPanel .lo-set label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--ink2,#9fb0c8)}
    #lostPanel .lo-set input{min-height:36px;font:15px var(--mono,monospace);padding:0 8px;border-radius:8px;border:1px solid var(--line2,rgba(255,255,255,.25));background:transparent;color:inherit;width:100%;box-sizing:border-box;text-transform:uppercase}
    #lostPanel .lo-set input::placeholder{text-transform:none}
    #lostPanel ol,#lostPanel ul{margin:6px 0 0;padding-left:20px;font-size:13.5px;line-height:1.5}
    #lostPanel .mono{font-family:var(--mono,monospace)}
    #lostPanel .disc{color:#ff4d6a;font-weight:700;font-size:12.5px;margin:10px 0 0}`;
  document.head.appendChild(css);

  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => Math.ceil(n).toLocaleString("en-US");
  const p2 = (n) => String(n).padStart(2, "0");
  const loc = (d) => `${p2(d.getHours())}${p2(d.getMinutes())}`;
  const zt = (d) => `${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z`;
  const AWY = /^(V|J|T|Q|TK)\d{1,4}$/;
  const PROC = /^[A-Z]{3,6}\d[A-Z]?$/;   // SID or STAR name such as FRDMM7 or JCOBY4

  // Altitude text to feet: 9000, 9,000, FL190, 190 (hundreds when under 1000)
  function feet(v) {
    const s = String(v ?? "").toUpperCase().replace(/[\s,]/g, "");
    if (!s) return null;
    let m = s.match(/^FL(\d{2,3})$/); if (m) return +m[1] * 100;
    m = s.match(/^(\d{1,5})$/); if (!m) return null;
    const n = +m[1];
    return n > 0 && n < 1000 ? n * 100 : n || null;
  }
  const altTxt = (ft) => (ft == null ? "?" : ft >= 18000 ? `FL${Math.round(ft / 100)}` : `${num(ft)} ft`);

  const cache = new Map();
  function cached(key, fn, ms = 36e5) {
    const c = cache.get(key);
    if (c && Date.now() - c.at < ms) return c.p;
    const p = Promise.resolve().then(fn);
    cache.set(key, { at: Date.now(), p });
    p.catch(() => cache.delete(key));
    return p;
  }

  // Segments of an airway between two fixes (undirected search over the airway's segments)
  async function airwayPart(awy, from, to) {
    const rows = (await cached(`a|${awy}`, () => rpc("airway", { awy }), 864e5)) || [];
    const adj = new Map();
    const add = (a, b, r) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push([b, r]); };
    for (const r of rows) { const a = String(r.s_ident || "").toUpperCase(), b = String(r.e_ident || "").toUpperCase(); if (a && b) { add(a, b, r); add(b, a, r); } }
    if (!adj.has(from) || !adj.has(to)) return null;
    const prev = new Map([[from, null]]), q = [from];
    while (q.length) {
      const x = q.shift();
      if (x === to) break;
      for (const [y, r] of adj.get(x) || []) if (!prev.has(y)) { prev.set(y, [x, r]); q.push(y); }
    }
    if (!prev.has(to)) return null;
    const segs = [];
    for (let x = to; prev.get(x); x = prev.get(x)[0]) { const [a, r] = prev.get(x); segs.unshift({ from: a, to: x, mea: r.mea, moca: r.moca, nm: r.length_nm }); }
    return segs;
  }

  // Route string to parts: airway legs, procedures and direct legs
  function parts(f) {
    const pts = f.points || [];
    const dep = String((pts[0] || {}).ident || "").toUpperCase(), dst = String((pts[pts.length - 1] || {}).ident || "").toUpperCase();
    const toks = String(f.route || "").toUpperCase().replace(/[,;]/g, " ").split(/[\s.]+/).filter((t) => t && !/^(DCT|DIRECT)$/.test(t));
    if (!toks.length || toks[0] !== dep) toks.unshift(dep);
    if (toks[toks.length - 1] !== dst) toks.push(dst);
    const out = [];
    for (let i = 0; i < toks.length - 1; i++) {
      const a = toks[i], b = toks[i + 1];
      if (AWY.test(b) && i + 2 < toks.length) { out.push({ kind: "awy", awy: b, from: a, to: toks[i + 2] }); i++; continue; }
      if (PROC.test(b) && !AWY.test(b)) {
        out.push({ kind: "proc", proc: b, from: a, to: toks[i + 2] || dst });
        if (i + 2 < toks.length) i++;
        continue;
      }
      if (PROC.test(a) || AWY.test(a)) continue;
      out.push({ kind: "dct", from: a, to: b });
    }
    return out;
  }

  async function build(f) {
    const pts = f.points || [];
    const dst = String((pts[pts.length - 1] || {}).ident || "").toUpperCase();
    let p = null; try { p = profile(f); } catch {}
    const lc = f.lcomm || {};
    const filed = feet(f.cruiseAlt || f.alt);
    const r = { f, dst, filed, asg: feet(lc.asg), exp: feet(lc.exp) ?? filed, expMin: lc.expMin === "" || lc.expMin == null ? 10 : +lc.expMin, efc: lc.efc || "" };
    r.dep = p && p.depLocal && !isNaN(p.depLocal) ? p.depLocal : null;
    r.eta = p && p.arrLocal && !isNaN(p.arrLocal) ? p.arrLocal : null;
    r.ete = p ? p.ete : null;
    r.parts = parts(f);
    await Promise.all(r.parts.filter((x) => x.kind === "awy").map(async (x) => {
      try { x.segs = await airwayPart(x.awy, x.from, x.to); } catch { x.err = true; }
      if (x.segs && x.segs.length) x.mea = Math.max(...x.segs.map((s) => +s.mea || 0)) || null;
    }));
    try {
      const pl = await cached(`p|${dst}`, () => fnGet(`plates?apt=${encodeURIComponent(dst.length === 4 && dst[0] === "K" ? dst.slice(1) : dst)}`));
      r.iaps = [...new Set(((pl && pl.charts) || []).filter((c) => c.code === "IAP" && !/CONT\.?\s*\d*$/i.test(c.name)).map((c) => c.name))];
    } catch { r.iaps = null; }
    return r;
  }

  function flyAlt(r, mea) {
    const c = [r.asg, mea, r.exp].filter((x) => x > 0);
    return c.length ? Math.max(...c) : null;
  }

  function efcDate(r) {
    const m = String(r.efc || "").replace(/\D/g, "").match(/^(\d{2})(\d{2})$/);
    if (!m || !r.eta) return null;
    const d = new Date(r.eta); d.setUTCHours(+m[1], +m[2], 0, 0);
    if (d - r.eta > 12 * 36e5) d.setUTCDate(d.getUTCDate() - 1);
    if (r.eta - d > 12 * 36e5) d.setUTCDate(d.getUTCDate() + 1);
    return d;
  }

  function paint(sec, r) {
    const rows = r.parts.map((x) => {
      if (x.kind === "awy") {
        const mea = x.mea, fa = flyAlt(r, mea);
        const segs = x.segs && x.segs.length > 1 ? `<div class="small muted">${x.segs.map((s) => `${h(s.from)} ${h(s.to)} ${s.mea ? num(s.mea) : "?"}`).join(", ")}</div>` : "";
        return `<tr><td>${h(x.from)} to ${h(x.to)}</td><td>${h(x.awy)}</td><td>${mea ? altTxt(mea) : x.err || !x.segs ? "not found, check the chart" : "?"}${segs}</td><td class="fly">${fa ? altTxt(fa) : "?"}</td></tr>`;
      }
      if (x.kind === "proc") return `<tr><td>${h(x.from)} to ${h(x.to)}</td><td>${h(x.proc)}</td><td colspan="2">Fly the procedure's published altitudes and its lost communication note on the chart</td></tr>`;
      const fa = flyAlt(r, null);
      return `<tr><td>${h(x.from)} to ${h(x.to)}</td><td>Direct</td><td>No published MEA. Use the minimum IFR altitude (14 CFR 91.177) from the chart</td><td class="fly">${fa ? `${altTxt(fa)} or the minimum IFR altitude if higher` : "?"}</td></tr>`;
    }).join("");
    const efc = efcDate(r);
    const leave = efc || r.eta;
    const mins = r.ete != null ? Math.round(r.ete * 60) : null;
    const expAt = r.dep && r.expMin > 0 ? new Date(+r.dep + r.expMin * 6e4) : null;
    const lc = r.f.lcomm || {};
    const hiMea = Math.max(0, ...r.parts.filter((x) => x.mea).map((x) => x.mea));
    const top = flyAlt(r, hiMea || null);
    sec.innerHTML = `<h2>Lost comms plan</h2>
      <p class="lo-v">If the radios fail in IMC: squawk <b class="mono">7600</b>, fly the route and altitudes below, and ${efc ? `leave the clearance limit at your EFC, <b class="mono">${zt(efc)}</b>` : leave ? `begin the approach at your ETA, <b class="mono">${zt(leave)}</b> (${loc(leave)} local)` : "begin the approach at your ETA"}.${top ? ` Highest altitude on the plan: <b>${altTxt(top)}</b>.` : ""}</p>
      <div class="lo-blk"><h3>Your clearance</h3>
        <div class="lo-set">
          <label>Last assigned altitude<input id="loAsg" inputmode="numeric" placeholder="e.g. 3000" value="${h(lc.asg || "")}"></label>
          <label>Expect altitude<input id="loExp" placeholder="${h(r.filed ? altTxt(r.filed).replace(" ft", "") : "e.g. 7000")}" value="${h(lc.exp || "")}"></label>
          <label>Expect it, minutes after departure<input id="loMin" inputmode="numeric" placeholder="10" value="${h(lc.expMin ?? "")}"></label>
          <label>EFC (Zulu, if given)<input id="loEfc" inputmode="numeric" placeholder="e.g. 1745" value="${h(lc.efc || "")}"></label>
        </div>
        <div class="small muted">Expect altitude starts as your filed altitude${r.filed ? ` (${altTxt(r.filed)})` : ""}. ${expAt ? `It applies from about <span class="mono">${zt(expAt)}</span>; before then fly the higher of the assigned altitude and the MEA.` : ""}</div>
      </div>
      <div class="lo-blk"><h3>Route: assigned, vectored, expected, filed</h3>
        <ol><li>The route in your last clearance.</li><li>If being vectored, direct to the fix, route or airway in the vector clearance.</li><li>If none, the route ATC said to expect.</li><li>Otherwise the filed route: <span class="mono">${h(r.f.route || "direct")}</span></li></ol>
      </div>
      <div class="lo-blk"><h3>Altitude: the highest of assigned, MEA and expected, for each part of the route</h3>
        <div class="lo-tw"><table><thead><tr><th>Leg</th><th>Via</th><th>Minimum</th><th>Fly</th></tr></thead><tbody>${rows || `<tr><td colspan="4">Add a route to build the plan.</td></tr>`}</tbody></table></div>
        <div class="small muted">MEAs from the FAA airway data. A higher MOCA, MCA or crossing restriction on the chart still applies, and climb to a higher MEA at the fix where it begins.</div>
      </div>
      <div class="lo-blk"><h3>Leaving the clearance limit at ${h(r.dst)}</h3>
        <ul>
          <li>If the clearance limit is a fix where an approach begins: begin descent from the en route altitude, or the approach, at the EFC if you have one, otherwise as close as possible to your ETA${r.eta ? `: <b class="mono">${zt(r.eta)}</b> (${loc(r.eta)} local, ${mins != null ? `${mins} min after the planned departure on the filed ETE; ` : ""}update it from the actual departure time)` : ""}.</li>
          <li>If the clearance limit is not a fix where an approach begins: leave it at the EFC, otherwise on arrival there, go to a fix where an approach begins and start the approach at the ETA.</li>
          ${r.iaps && r.iaps.length ? `<li>Approaches at ${h(r.dst)}: <span class="mono">${r.iaps.slice(0, 8).map(h).join(", ")}${r.iaps.length > 8 ? ` and ${r.iaps.length - 8} more` : ""}</span></li>` : r.iaps ? `<li class="warn">No published instrument approach found at ${h(r.dst)}. Plan where you would go.</li>` : ""}
        </ul>
      </div>
      <div class="lo-blk"><h3>Every time</h3>
        <ul>
          <li>If you are in VFR conditions, or reach them, stay VFR and land as soon as practicable (14 CFR 91.185(b)).</li>
          <li>Try the last frequency, the next frequency on the route, the previous one and 121.5. Listen on the VOR or NDB voice.</li>
          <li>A phone call to ATC or Flight Service may work at lower altitudes. Tell ATC after landing.</li>
        </ul>
      </div>
      <p class="disc">Advisory planning aid only. 14 CFR 91.185, the AIM and the charts govern; check every MEA, MCA and procedure note on current charts.</p>`;
    const bind = (id, k) => {
      const el = sec.querySelector(id); if (!el) return;
      el.onchange = () => {
        const f = currentFlight(); if (!f) return;
        f.lcomm = { ...(f.lcomm || {}), [k]: el.value.trim().toUpperCase() };
        save();
        sec.dataset.k = "";
        kick();
      };
    };
    bind("#loAsg", "asg"); bind("#loExp", "exp"); bind("#loMin", "expMin"); bind("#loEfc", "efc");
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
    let sec = page.querySelector(":scope > #lostPanel");
    if (!show) { if (sec) sec.remove(); const j = page.querySelector('#bfJump [data-s="#lostPanel"]'); if (j) j.remove(); return; }
    busy = true;
    try {
      if (!sec) { sec = document.createElement("section"); sec.className = "panel"; sec.id = "lostPanel"; sec.dataset.k = ""; sec.innerHTML = `<h2>Lost comms plan</h2><p class="muted">Reading the route and airway altitudes…</p>`; }
      const anchor = ["#iaPanel", "#acPanel", "#ltPanel", "#rpPanel", "#dpPanel"].map((s) => page.querySelector(":scope > " + s)).find(Boolean);
      if (anchor) { if (anchor.nextElementSibling !== sec) anchor.after(sec); } else if (!sec.isConnected) page.appendChild(sec);
      const j = page.querySelector("#bfJump");
      if (j && !j.querySelector('[data-s="#lostPanel"]')) {
        const a = document.createElement("a");
        a.href = "#"; a.dataset.s = "#lostPanel"; a.textContent = "Lost comms";
        a.onclick = (e) => { e.preventDefault(); const s = document.getElementById("lostPanel"); if (s) { if (!s.offsetParent && window.AeroQuickBrief) try { AeroQuickBrief.apply("full"); } catch (x) {} if (window.AeroPanels && s.classList.contains("pnl-min")) AeroPanels.setMin(s, false, true); s.style.scrollMarginTop = "84px"; s.scrollIntoView({ block: "start", behavior: "smooth" }); } };
        j.appendChild(a);
      }
      const key = `${f.id}|${f.route || ""}|${f.cruiseAlt || f.alt || ""}|${f.date}|${f.time}|${f.tail}|${JSON.stringify(f.lcomm || {})}`;
      if (sec.dataset.k !== key) {
        sec.dataset.k = key;
        const my = ++gen;
        let r = null;
        try { r = await build(f); } catch (e) { console.error(e); }
        if (my !== gen) return;
        if (sec.isConnected) { if (r) paint(sec, r); else sec.innerHTML = `<h2>Lost comms plan</h2><p class="muted">The lost comms plan could not load right now.</p>`; }
      }
    } catch (e) { console.error(e); }
    finally { setTimeout(() => (busy = false), 0); }
  }
  const kick = () => { clearTimeout(t); t = setTimeout(apply, 500); };
  new MutationObserver((list) => {
    if (busy) return;
    if (list.every((m) => m.target.closest && m.target.closest("#lostPanel"))) return;
    kick();
  }).observe(document.getElementById("view") || document.body, { childList: true, subtree: true });
  window.addEventListener("hashchange", kick);
  kick();
  window.AeroLostComms = { feet, parts, airwayPart, flyAlt };

  // Demo tour and narrated tutorial (Mario can ask for the new narration line to be recorded)
  try {
    if (typeof TOURS !== "undefined") {
      const st = TOURS.civil && TOURS.civil.steps;
      if (Array.isArray(st) && !st._p355) {
        st._p355 = true;
        const i = st.findIndex((s) => s[0] === "#/brief");
        if (i >= 0) st[i] = [st[i][0], st[i][1], `${st[i][2]} Lost comms plan turns an IFR route into the altitudes and times to fly if the radios fail.`, ...st[i].slice(3)];
      }
    }
  } catch {}
  try {
    const T = window.AeroTutorial && AeroTutorial.scripts;
    const sc = T && T.civil && T.civil.scenes;
    if (sc && !sc._p355) {
      sc._p355 = true;
      let at = sc.findIndex((s) => s.hash === "#/feedback");
      if (at < 0) at = sc.length - 1;
      sc.splice(at, 0, { hash: "#/brief", sel: "#lostPanel, #bfBluf", wait: "#bfBluf", text: "On an IFR flight, Lost comms plan briefs a radio failure before you need it: the route to fly, the altitude for each part of the route from the airway minimums and your clearance, and when to start the approach. Enter your assigned and expected altitudes and it updates." });
    }
  } catch (e) { console.error(e); }
})();
