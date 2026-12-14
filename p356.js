"use strict";
/* p356: Days ahead outlook on the flight brief (December 14, 2026, scheduled competitive upgrade).
   Garmin Pilot now puts a Daily Weather tab on phones for planning days out, and ForeFlight shows a multi day
   outlook on its map. AeroSignal's weather starts once TAFs cover the flight (about 30 hours out; p32 says
   "Forecasts are not out yet" before that), so a pilot planning a weekend trip on Monday had nothing to go on.
   This panel reads the free National Weather Service point forecast (api.weather.gov gridpoints, the data
   behind weather.gov) for the departure and destination airports and grades each of the next seven days for
   the flight's own time window (planned departure to arrival, one hour either side):
   Poor: thunderstorms, freezing rain or drizzle, wind or gust above the pilot's limit, gust spread above the
   pilot's limit, snow likely, or rain likely under a full overcast. Watch: wind or gust within 5 kt of the limit,
   rain or snow chance of 30 percent or more, sky cover of 88 percent or more (overcast, ceiling not forecast), fog.
   Good: none of these. Limits come from the pilot's personal minimums (window.AeroMins, p32), else 25 kt and
   10 kt spread. Tap a day for the reasons and a button that moves the flight to that day.
   Public data only, fetched straight from the NWS like p258 does with NOAA nowCOAST (CORS allowed, no key).
   US airports only; a short note elsewhere. Nothing is stored except the flight date when the pilot asks.
   Advisory; the disclaimer is bold and red. Hidden on mission briefs (they have their own route).
   Panel position: after #lostPanel (p355), the end of the brief chain, falling back to #iaPanel, #acPanel,
   #ltPanel (COORDINATION.md). Nothing else anchors to #lostPanel. A chip in the jump bar (#bfJump).
   Loads at the end of the list. window.AeroDaysAhead. */
(function () {
  const css = document.createElement("style");
  css.textContent = `
    #daoPanel .da-v{font-size:14.5px;line-height:1.5;margin:4px 0 8px}
    #daoPanel .da-tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
    #daoPanel table{border-collapse:collapse;width:100%;font-size:13px;margin:4px 0}
    #daoPanel th,#daoPanel td{padding:6px 6px;text-align:left;border-bottom:1px solid var(--line2,rgba(255,255,255,.08));vertical-align:top}
    #daoPanel th{color:var(--ink2,#9fb0c8);font-weight:600;font-size:11.5px}
    #daoPanel tr.day{cursor:pointer}
    #daoPanel tr.day:hover td{background:rgba(255,255,255,.03)}
    #daoPanel tr.plan td:first-child{box-shadow:inset 3px 0 0 var(--amber,#ffb648)}
    #daoPanel tr.sel td{background:rgba(61,224,255,.07)}
    #daoPanel td.dn{white-space:nowrap;font-weight:700}
    #daoPanel td.dn small{display:block;font-weight:400;color:var(--ink2,#9fb0c8);font-size:11px}
    #daoPanel .g{display:inline-block;min-width:44px;text-align:center;border-radius:999px;padding:1px 8px;font:700 11px var(--mono,monospace);color:#04121f}
    #daoPanel .g.good{background:#46e39b}#daoPanel .g.watch{background:#ffb648}#daoPanel .g.poor{background:#ff4d6a}#daoPanel .g.na{background:#6b7a90}
    #daoPanel .s{display:block;font:12px var(--mono,monospace);color:var(--ink2,#9fb0c8);margin-top:3px;line-height:1.35}
    #daoPanel .da-det{border-top:1px solid var(--line2,rgba(255,255,255,.1));padding:10px 0 2px;margin-top:6px;font-size:13.5px;line-height:1.5}
    #daoPanel .da-det ul{margin:4px 0 8px;padding-left:20px}
    #daoPanel .da-key{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--ink2,#9fb0c8);margin:8px 0 0}
    #daoPanel .disc{color:#ff4d6a;font-weight:700;font-size:12.5px;margin:10px 0 0}`;
  document.head.appendChild(css);

  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const KT = 0.539957;
  const p2 = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const dayName = (d) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const RANK = { good: 0, watch: 1, poor: 2, na: -1 };
  const WORD = { good: "Good", watch: "Watch", poor: "Poor", na: "No data" };

  // ISO 8601 interval "2026-12-14T06:00:00+00:00/PT3H" or ".../P1DT6H" to [start ms, end ms]
  function span(v) {
    const [a, d] = String(v || "").split("/");
    const s = Date.parse(a);
    if (isNaN(s)) return null;
    const m = String(d || "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/);
    const ms = m ? ((+m[1] || 0) * 24 + (+m[2] || 0)) * 36e5 + (+m[3] || 0) * 6e4 : 36e5;
    return [s, s + (ms || 36e5)];
  }
  // Values of one gridpoint layer that overlap [a, b]
  function over(layer, a, b) {
    const out = [];
    for (const x of (layer && layer.values) || []) {
      const sp = span(x.validTime);
      if (sp && sp[0] < b && sp[1] > a) out.push(x.value);
    }
    return out;
  }
  const maxOf = (arr) => { const n = arr.filter((v) => typeof v === "number" && isFinite(v)); return n.length ? Math.max(...n) : null; };

  // Grade one airport for one window
  function grade(P, a, b, M) {
    const wind = maxOf(over(P.windSpeed, a, b)), gust = maxOf(over(P.windGust, a, b));
    const sky = maxOf(over(P.skyCover, a, b)), pop = maxOf(over(P.probabilityOfPrecipitation, a, b));
    const pts = maxOf(over(P.probabilityOfThunder, a, b));
    const dirs = over(P.windDirection, a, b).filter((v) => typeof v === "number");
    const wx = [];
    for (const v of over(P.weather, a, b)) for (const w of v || []) if (w && w.weather) wx.push(w);
    if (wind == null && sky == null && pop == null) return { g: "na", why: ["No forecast for this time yet."] };
    const wk = wind == null ? null : Math.ceil(wind * KT), gk = gust == null ? null : Math.ceil(gust * KT);
    const top = Math.max(wk || 0, gk || 0), spread = gk != null && wk != null ? Math.max(0, gk - wk) : 0;
    const has = (re) => wx.some((w) => re.test(w.weather));
    const likely = (re) => wx.some((w) => re.test(w.weather) && /likely|definite|occasional|frequent|numerous|widespread/.test(w.coverage || ""));
    const poor = [], watch = [];
    if (has(/thunder/) || (pts != null && pts >= 25)) poor.push("Thunderstorms in the forecast");
    if (has(/freezing|ice_pellets/)) poor.push("Freezing rain, drizzle or ice pellets in the forecast");
    if (top > M.wind) poor.push(`Wind up to ${top} kt, above your ${M.wind} kt limit`);
    else if (top >= M.wind - 5 && top > 0) watch.push(`Wind up to ${top} kt, near your ${M.wind} kt limit`);
    if (spread > M.spread) poor.push(`Gusts ${spread} kt over the steady wind, above your ${M.spread} kt spread`);
    if (has(/snow/) && (likely(/snow/) || (pop != null && pop >= 50))) poor.push("Snow likely");
    else if (has(/snow/)) watch.push("A chance of snow");
    if (pop != null && pop >= 70 && sky != null && sky >= 90 && !poor.length) poor.push(`Precipitation ${pop}% likely under a full overcast`);
    else if (pop != null && pop >= 30) watch.push(`Precipitation chance ${pop}%`);
    if (sky != null && sky >= 88) watch.push(`Sky cover ${Math.ceil(sky)}% (overcast; the ceiling is not forecast this far out)`);
    if (has(/fog/)) watch.push("Fog in the forecast");
    const dir = dirs.length ? Math.round(dirs[0] / 10) * 10 || 360 : null;
    const sum = [
      wk != null ? `${dir != null ? p2(dir / 10) + "0°" : "VRB"} ${wk}${gk && gk > wk ? "G" + gk : ""} kt` : "",
      pop != null ? `${pop}% precip` : "",
      sky != null ? `${Math.ceil(sky)}% sky` : "",
    ].filter(Boolean).join(" · ");
    const g = poor.length ? "poor" : watch.length ? "watch" : "good";
    return { g, why: poor.concat(watch), sum, top, spread, pop, sky };
  }

  // NWS lookups: point to grid (kept a day), grid data (kept an hour)
  const cache = new Map();
  function cached(key, ms, fn) {
    const c = cache.get(key);
    if (c && Date.now() - c.at < ms) return c.p;
    const p = Promise.resolve().then(fn);
    cache.set(key, { at: Date.now(), p });
    p.catch(() => cache.delete(key));
    return p;
  }
  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: "application/geo+json" } });
    if (r.status === 404) { const e = new Error("outside"); e.outside = true; throw e; }
    if (!r.ok) throw new Error("nws " + r.status);
    return r.json();
  }
  function gridFor(lat, lon) {
    const key = `${(+lat).toFixed(4)},${(+lon).toFixed(4)}`;
    return cached("pt|" + key, 864e5, async () => {
      const j = await getJSON(`https://api.weather.gov/points/${key}`);
      const u = j && j.properties && j.properties.forecastGridData;
      if (!u || !/^https:\/\/api\.weather\.gov\/gridpoints\//.test(u)) { const e = new Error("outside"); e.outside = true; throw e; }
      return u;
    }).then((u) => cached("gd|" + u, 36e5, async () => (await getJSON(u)).properties || {}));
  }

  function limits() {
    let M = null;
    try { M = window.AeroMins && AeroMins.mins ? AeroMins.mins() : null; } catch {}
    const w = +((M && M.wind) || 25), s = +((M && M.spread) || 10);
    return { wind: w > 0 ? w : 25, spread: s > 0 ? s : 10 };
  }

  async function build(f) {
    const pts = (f.points || []).filter((p) => isFinite(p.lat) && isFinite(p.lon));
    const dep = pts[0], dst = pts[pts.length - 1];
    let pr = null; try { pr = profile(f); } catch {}
    const depT = pr && pr.depLocal && !isNaN(pr.depLocal) ? new Date(pr.depLocal) : new Date(`${f.date}T${f.time || "12:00"}:00`);
    const eteH = pr && isFinite(pr.ete) ? Math.min(pr.ete, 12) : 1.5;
    const ends = dst && (dst.ident !== dep.ident || Math.abs(dst.lat - dep.lat) > 0.01) ? [dep, dst] : [dep];
    const res = await Promise.allSettled(ends.map((p) => gridFor(p.lat, p.lon)));
    if (res.every((r) => r.status === "rejected")) {
      return { err: res.some((r) => r.reason && r.reason.outside) ? "outside" : "down", ends };
    }
    const M = limits();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d0 = new Date(today); d0.setDate(today.getDate() + i);
      const st = new Date(d0); st.setHours(depT.getHours(), depT.getMinutes(), 0, 0);
      const a = st.getTime() - 36e5, b = st.getTime() + (eteH + 1) * 36e5;
      const past = b < Date.now();
      const per = ends.map((p, k) => {
        const r = res[k];
        if (r.status !== "fulfilled") return { g: "na", why: [r.reason && r.reason.outside ? "Outside the NWS forecast area." : "The NWS forecast did not load."] };
        return past ? { g: "na", why: ["This time has passed."] } : grade(r.value, Math.max(a, Date.now()), b, M);
      });
      const known = per.filter((x) => x.g !== "na");
      const g = known.length ? known.reduce((w, x) => (RANK[x.g] > RANK[w] ? x.g : w), "good") : "na";
      days.push({ d: d0, key: ymd(d0), start: st, g, per, past });
    }
    return { ends, days, M, depT, eteH, planned: f.date, partial: res.some((r) => r.status === "rejected") };
  }

  function lead(r) {
    const pd = r.days.find((d) => d.key === r.planned);
    const best = r.days.filter((d) => !d.past && d.g !== "na").sort((x, y) => RANK[x.g] - RANK[y.g] || x.d - y.d)[0];
    const time = `${p2(r.depT.getHours())}${p2(r.depT.getMinutes())}`;
    let s = "";
    if (pd && pd.g !== "na") s = `Your planned day, <b>${h(dayName(pd.d))}</b> at ${time}: <span class="g ${pd.g}">${WORD[pd.g]}</span>${pd.g === "good" ? " at both ends on this outlook." : pd.g === "watch" ? ". Something to watch; tap the day for why." : ". Tap the day for why."}`;
    else if (pd) s = `Your planned day, <b>${h(dayName(pd.d))}</b>, has no usable forecast for ${time} yet.`;
    else s = `Your planned date is outside the 7 day outlook. Each day below is graded for a ${time} departure.`;
    if (best && (!pd || RANK[best.g] < RANK[pd.g])) s += `<br>Best day in the outlook for this time: <b>${h(dayName(best.d))}</b> (<span class="g ${best.g}">${WORD[best.g]}</span>).`;
    return s;
  }

  function paint(sec, r, f) {
    if (r.err) {
      sec.innerHTML = `<h2>Days ahead</h2><p class="small muted" style="margin:0">${r.err === "outside" ? "The National Weather Service outlook covers United States airports only." : "The National Weather Service outlook could not load right now. Try again later or check weather.gov."}</p>`;
      return;
    }
    const sel = sec.dataset.sel || r.planned;
    const head = r.ends.map((p) => `<th>${h(p.ident || "")}</th>`).join("");
    const rows = r.days.map((d) => `<tr class="day${d.key === r.planned ? " plan" : ""}${d.key === sel ? " sel" : ""}" data-k="${d.key}" tabindex="0">
        <td class="dn">${h(d.d.toLocaleDateString("en-US", { weekday: "short" }))}<small>${h(d.d.toLocaleDateString("en-US", { month: "short", day: "numeric" }))}${d.key === r.planned ? " · planned" : ""}</small></td>
        ${d.per.map((x) => `<td><span class="g ${x.g}">${WORD[x.g]}</span>${x.sum ? `<span class="s">${h(x.sum)}</span>` : ""}</td>`).join("")}</tr>`).join("");
    const sd = r.days.find((d) => d.key === sel);
    let det = "";
    if (sd) {
      det = `<div class="da-det"><b>${h(dayName(sd.d))}</b>, ${p2(sd.start.getHours())}${p2(sd.start.getMinutes())} local departure, about ${Math.ceil(r.eteH * 10) / 10} hr en route`;
      sd.per.forEach((x, k) => {
        det += `<div style="margin-top:6px"><b>${h(r.ends[k].ident || "")}</b> <span class="g ${x.g}">${WORD[x.g]}</span><ul>${x.why.length ? x.why.map((w) => `<li>${h(w)}</li>`).join("") : "<li>Nothing flagged in the outlook for this window.</li>"}</ul></div>`;
      });
      if (sd.key !== r.planned && !sd.past) det += `<button class="btn sec sm" type="button" id="daMove">Move my flight to ${h(dayName(sd.d))}</button>`;
      det += `</div>`;
    }
    sec.innerHTML = `<h2>Days ahead</h2>
      <p class="da-v">${lead(r)}</p>
      <div class="da-tw"><table><thead><tr><th>Day</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      ${det}
      <div class="da-key"><span><span class="g good">Good</span> nothing flagged</span><span><span class="g watch">Watch</span> near your limits, rain, overcast or fog</span><span><span class="g poor">Poor</span> storms, ice, snow or wind past your limits</span></div>
      <p class="small muted" style="margin:8px 0 0">Graded for your departure time to about an hour after arrival, against your wind limits (${r.M.wind} kt, ${r.M.spread} kt gust spread; set them under Personal minimums). From the National Weather Service point forecast (weather.gov). It does not forecast ceilings or visibility this far out. Within about 30 hours of departure, When to go and the brief weather use the TAFs.${r.partial ? " One airport's forecast did not load." : ""}</p>
      <p class="disc">Planning outlook only, not an aviation weather forecast. Get an official briefing (1800wxbrief.com) before every flight.</p>`;
    sec.querySelectorAll("tr.day").forEach((tr) => {
      const pick = () => { sec.dataset.sel = tr.dataset.k; paint(sec, r, f); };
      tr.onclick = pick;
      tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } };
    });
    const mv = sec.querySelector("#daMove");
    if (mv) mv.onclick = () => {
      const cf = currentFlight(); if (!cf || !sd) return;
      cf.date = sd.key;
      if (cf.wxAutoAt) { cf.wxText = ""; cf.wxAutoAt = null; }
      cf.updated = Date.now();
      save();
      sec.dataset.sel = ""; sec.dataset.k = "";
      toast(`Flight moved to ${dayName(sd.d)}${cf.wxText ? ". Update the weather you pasted for the new day." : ""}`);
      go();
    };
  }

  let busy = false, t = 0, gen = 0;
  async function apply() {
    if (busy || !/^#\/brief(\/|$|\?)/.test(location.hash || "")) return;
    const page = document.querySelector("#view .page");
    let f = null; try { f = currentFlight(); } catch {}
    if (!page || !f || !page.querySelector(":scope > h1") || page.querySelector("#offSnap")) return;
    const show = !f.missionId && (f.points || []).some((p) => isFinite(p.lat) && isFinite(p.lon));
    let sec = page.querySelector(":scope > #daoPanel");
    if (!show) { if (sec) sec.remove(); const j = page.querySelector('#bfJump [data-s="#daoPanel"]'); if (j) j.remove(); return; }
    busy = true;
    try {
      if (!sec) { sec = document.createElement("section"); sec.className = "panel"; sec.id = "daoPanel"; sec.dataset.k = ""; sec.innerHTML = `<h2>Days ahead</h2><p class="muted">Reading the National Weather Service outlook…</p>`; }
      const anchor = ["#lostPanel", "#iaPanel", "#acPanel", "#ltPanel", "#rpPanel", "#dpPanel"].map((s) => page.querySelector(":scope > " + s)).find(Boolean);
      if (anchor) { if (anchor.nextElementSibling !== sec) anchor.after(sec); } else if (!sec.isConnected) page.appendChild(sec);
      const j = page.querySelector("#bfJump");
      if (j && !j.querySelector('[data-s="#daoPanel"]')) {
        const a = document.createElement("a");
        a.href = "#"; a.dataset.s = "#daoPanel"; a.textContent = "Days ahead";
        a.onclick = (e) => { e.preventDefault(); const s = document.getElementById("daoPanel"); if (s) { if (!s.offsetParent && window.AeroQuickBrief) try { AeroQuickBrief.apply("full"); } catch (x) {} if (window.AeroPanels && s.classList.contains("pnl-min")) AeroPanels.setMin(s, false, true); s.style.scrollMarginTop = "84px"; s.scrollIntoView({ block: "start", behavior: "smooth" }); } };
        j.appendChild(a);
      }
      const pts = f.points || [];
      const key = `${f.id}|${pts.map((p) => p.ident).join(",")}|${f.date}|${f.time}|${f.tail}|${JSON.stringify(limits())}|${new Date().getHours()}`;
      if (sec.dataset.k !== key) {
        sec.dataset.k = key;
        const my = ++gen;
        let r = null;
        try { r = await build(f); } catch (e) { console.error(e); }
        if (my !== gen) return;
        if (sec.isConnected) { if (r) paint(sec, r, f); else sec.innerHTML = `<h2>Days ahead</h2><p class="muted">The outlook could not load right now.</p>`; }
      }
    } catch (e) { console.error(e); }
    finally { setTimeout(() => (busy = false), 0); }
  }
  const kick = () => { clearTimeout(t); t = setTimeout(apply, 500); };
  new MutationObserver((list) => {
    if (busy) return;
    if (list.every((m) => m.target.closest && m.target.closest("#daoPanel"))) return;
    kick();
  }).observe(document.getElementById("view") || document.body, { childList: true, subtree: true });
  window.addEventListener("hashchange", kick);
  kick();
  window.AeroDaysAhead = { grade, span, gridFor };

  // Demo tour and narrated tutorial (Mario can ask for the new narration line to be recorded)
  try {
    if (typeof TOURS !== "undefined") {
      for (const k of ["civil", "military"]) {
        const st = TOURS[k] && TOURS[k].steps;
        if (!Array.isArray(st) || st._p356) continue;
        st._p356 = true;
        const i = st.findIndex((s) => s[0] === "#/brief");
        if (i >= 0) st[i] = [st[i][0], st[i][1], `${st[i][2]} Days ahead grades the next seven days at both ends of the route for your departure time, so you can pick the best day.`, ...st[i].slice(3)];
      }
    }
  } catch {}
  try {
    const T = window.AeroTutorial && AeroTutorial.scripts;
    const sc = T && T.civil && T.civil.scenes;
    if (sc && !sc._p356) {
      sc._p356 = true;
      let at = sc.findIndex((s) => s.hash === "#/feedback");
      if (at < 0) at = sc.length - 1;
      sc.splice(at, 0, { hash: "#/brief", sel: "#daoPanel, #bfBluf", wait: "#bfBluf", text: "Planning a few days out? Days ahead reads the National Weather Service forecast for both airports and grades each of the next seven days for your departure time against your own wind limits. Tap a day to see why, and move the flight to it with one tap." });
    }
  } catch (e) { console.error(e); }
})();
