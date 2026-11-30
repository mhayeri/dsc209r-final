import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm";
import * as topojson from "https://cdn.jsdelivr.net/npm/topojson-client@3/+esm";

// After the Peak - story page. Charts built straight from data.json, linked by one
// selected state (click or dropdown) and a hover preview.
const [data, us] = await Promise.all([
  d3.json("data.json"),
  d3.json("https://cdn.jsdelivr.net/npm/us-atlas@3/states-albers-10m.json"),
]);

const P = data.periods; // "YYYY-MM", 137 of them
const MONTHS = ["", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const MINUS = "−";
const xOf = (i) => +P[i].slice(0, 4) + (+P[i].slice(5) - 1) / 12; // decimal year
const X = P.map((_, i) => xOf(i));
const yearEnding = (i) => `year ending ${MONTHS[+P[i].slice(5)]} ${P[i].slice(0, 4)}`;
const X_MIN = 2015, X_MAX = 2026.4;

const fmtInt = d3.format(",");
const fmtRate = d3.format(".1f");
// round half toward zero, matching the static charts (−58.5% reads −58%)
const rnd = (v) => Math.sign(v) * Math.ceil(Math.abs(v) - 0.5);
const pctStr = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "") + Math.abs(rnd(v)) + "%";

// Moose's static-chart palette (Okabe-Ito, colorblind-safe)
const INK = "#1a1a1a", GRAY = "#9aa0a6", BLUE = "#0072b2", ORANGE = "#d55e00";

// change-from-peak shade: 0% -> light, −70% -> dark blue (mirrors static chart 3)
const shade = (v) => {
  const t = Math.max(0, Math.min(1, -v / 70));
  return d3.interpolateBlues(0.12 + 0.82 * t);
};

const yearAxis = (sel, x, H, m) =>
  sel.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).tickValues(d3.range(2015, 2027)).tickFormat(d3.format("d")));

const tooltip = d3.select("#tooltip");
function showTip(event, html) {
  tooltip.attr("hidden", null).html(html);
  const { offsetWidth: tw, offsetHeight: th } = tooltip.node();
  const left = event.clientX + 14 + tw > innerWidth ? event.clientX - 14 - tw : event.clientX + 14;
  const top = event.clientY + 14 + th > innerHeight ? event.clientY - 14 - th : event.clientY + 14;
  tooltip.style("left", `${Math.max(0, left)}px`).style("top", `${Math.max(0, top)}px`);
}
const hideTip = () => tooltip.attr("hidden", true);

// ---------------------------------------------------------------- shared data + selection helpers
const ENTRIES = Object.entries(data.statePeak); // [name, {peakIdx, ratePeak, rateNow, pctChange,...}]
const BY_DROP = [...ENTRIES].sort((a, b) => a[1].pctChange - b[1].pctChange);
const DROPS = BY_DROP.slice(0, 5), HOLDOUTS = BY_DROP.slice(-5).reverse();
const RANK = new Map(BY_DROP.map(([n], i) => [n, i + 1]));
const NAT = data.nationalPeak.total, LAST = P.length - 1;
const monthYear = (i) => `${MONTHS[+P[i].slice(5)]} ${P[i].slice(0, 4)}`;
const joinNames = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
const nm = (d) => d?.properties?.name ?? (Array.isArray(d) ? d[0] : d);
const stagger = (items, gap) => {
  items.sort((a, b) => a.y - b.y);
  for (let k = 1; k < items.length; k++) if (items[k].y - items[k - 1].y < gap) items[k].y = items[k - 1].y + gap;
  return items;
};
const stateLabel = (name, v) => v.pctChange === 0 ? `${name}, at its peak` : `${name} ${pctStr(v.pctChange)}`;
const stateTip = (name, v) => `<strong>${name}</strong><br>${fmtRate(v.ratePeak)} per 100k at peak, ${fmtRate(v.rateNow)} now<br>` +
  `<span class="tt-sub">${v.pctChange === 0 ? "at its peak" : pctStr(v.pctChange) + " from peak"}, peaked ${yearEnding(v.peakIdx)}</span>`;

const HIGH_STILL = BY_DROP.filter(([, v]) => v.pctChange < -50 && v.rateNow > NAT.ratePeak).map(([n]) => n).sort();
const N_EARLY = ENTRIES.filter(([, v]) => v.peakIdx <= NAT.peakIdx).length, N_LATE = ENTRIES.length - N_EARLY;

let selected = "California", preview = null;
let mapMetric = "change"; // "change" | "rate". Written only by setMetric().
let brushed = null; // null = no brush, else Set of state names. Written only by setBrush().
let brushIdx = null; // [lo, hi] inclusive period indices. Written only by setBrush().
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const MED_ALL_CHG = d3.median(ENTRIES, ([, v]) => v.pctChange), MED_ALL_RATE = d3.median(ENTRIES, ([, v]) => v.rateNow);

// map metric helpers
const RATES = ENTRIES.map(([, v]) => v.rateNow);
const RATE_LO = Math.floor(d3.min(RATES) / 5) * 5, RATE_HI = Math.ceil(d3.max(RATES) / 5) * 5;
const rateShade = (v) => d3.interpolateRdPu(0.10 + 0.75 * Math.max(0, Math.min(1, (v - RATE_LO) / (RATE_HI - RATE_LO))));
const RATE_RANK = (name) => 1 + ENTRIES.filter(([, v]) => v.rateNow > data.statePeak[name].rateNow).length;
const ord = (n) => n + (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const mapFill = (name) => {
  const st = data.statePeak[name];
  if (!st) return "#eee";
  return mapMetric === "rate" ? rateShade(st.rateNow) : st.pctChange === 0 ? ORANGE : shade(st.pctChange);
};

function link(sel) {
  return sel.classed("lk", true)
    .on("mouseenter.link", (e, d) => previewState(nm(d)))
    .on("mouseleave.link", () => previewState(null))
    .on("click.link", (e, d) => selectState(nm(d)));
}

// ---------------------------------------------------------------- Act 1: national trend
function nationalTrend() {
  const s = data.national.total;
  const pk = data.nationalPeak.total;
  const pi = pk.peakIdx;
  const W = 900, H = 420, m = { top: 30, right: 150, bottom: 40, left: 72 };
  const svg = d3.select("#chart-national");
  const x = d3.scaleLinear().domain([X_MIN, X_MAX]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, 120000]).range([H - m.bottom, m.top]);

  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("~s")))
    .call((g) => g.selectAll(".tick line").clone().attr("x2", W - m.right - m.left).attr("class", "gridline"));
  yearAxis(svg, x, H, m);
  svg.append("text").attr("class", "axis-label").attr("transform", `translate(16,${(m.top + H - m.bottom) / 2}) rotate(-90)`)
    .attr("text-anchor", "middle").text("deaths in the prior 12 months");

  const pts = s.map((v, i) => ({ x: X[i], v }));
  const line = d3.line().x((d) => x(d.x)).y((d) => y(d.v));
  svg.append("path").datum(pts.slice(0, pi + 1)).attr("class", "pre-peak").attr("d", line);
  svg.append("path").datum(pts.slice(pi)).attr("class", "post-peak").attr("d", line);

  svg.append("circle").attr("class", "peak-dot").attr("r", 4).attr("cx", x(X[pi])).attr("cy", y(s[pi]));
  svg.append("circle").attr("class", "now-dot").attr("r", 4).attr("cx", x(X[s.length - 1])).attr("cy", y(s[s.length - 1]));

  svg.append("text").attr("class", "anno").attr("x", x(X[pi]) - 6).attr("y", y(s[pi]) - 24)
    .attr("text-anchor", "end").attr("font-weight", "700").text(`Peak: ${fmtInt(s[pi])}`);
  svg.append("text").attr("class", "anno").attr("x", x(X[pi]) - 6).attr("y", y(s[pi]) - 10)
    .attr("text-anchor", "end").attr("fill", GRAY).attr("font-size", "10px").text(yearEnding(pi));

  svg.append("text").attr("class", "anno-blue").attr("x", x(2024.9)).attr("y", y(92000))
    .text(`${pctStr(pk.pctChange)} in ${s.length - 1 - pi} months`);

  const nx = x(X[s.length - 1]) + 8;
  svg.append("text").attr("class", "anno").attr("x", nx).attr("y", y(s[s.length - 1]) - 4).attr("font-weight", "700").text(fmtInt(s[s.length - 1]));
  svg.append("text").attr("class", "anno").attr("x", nx).attr("y", y(s[s.length - 1]) + 11).attr("fill", GRAY).attr("font-size", "10px").text(yearEnding(s.length - 1));
}

// ---------------------------------------------------------------- Act 2: drugs indexed to own peak
function drugsIndexed() {
  const spec = [
    ["total", "All overdose deaths", INK],
    ["synthetic", "Synthetic opioids (fentanyl)", "#e69f00"],
    ["heroin", "Heroin", "#56b4e9"],
    ["cocaine", "Cocaine", "#009e73"],
    ["psychostim", "Psychostimulants", "#cc79a7"],
  ];
  const W = 900, H = 420, m = { top: 52, right: 210, bottom: 40, left: 54 };
  const svg = d3.select("#chart-drugs");
  const x = d3.scaleLinear().domain([X_MIN, X_MAX]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, 105]).range([H - m.bottom, m.top]);

  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).tickValues([0, 25, 50, 75, 100]).tickFormat((d) => d + "%"))
    .call((g) => g.selectAll(".tick line").clone().attr("x2", W - m.right - m.left).attr("class", "gridline"));
  yearAxis(svg, x, H, m);
  svg.append("line").attr("x1", m.left).attr("x2", W - m.right).attr("y1", y(100)).attr("y2", y(100))
    .attr("stroke", "#888").attr("stroke-dasharray", "2 2");
  svg.append("text").attr("class", "axis-label").attr("transform", `translate(14,${(m.top + H - m.bottom) / 2}) rotate(-90)`)
    .attr("text-anchor", "middle").text("12-month deaths, % of own peak");

  const line = d3.line().defined((d) => d.v != null).x((d) => x(d.x)).y((d) => y(d.v));
  // stagger end labels at least 6 points apart
  const ends = spec.map(([k], i) => ({ i, v: data.nationalIndexed[k].at(-1) })).sort((a, b) => a.v - b.v);
  const yEnd = {};
  let prev = -99;
  for (const e of ends) prev = yEnd[e.i] = Math.max(e.v, prev + 6);

  spec.forEach(([k, name, c], i) => {
    const series = data.nationalIndexed[k].map((v, j) => ({ x: X[j], v }));
    svg.append("path").datum(series).attr("class", `drug-line${k === "total" ? " total" : ""}`).attr("stroke", c).attr("d", line);
    const lx = x(X.at(-1));
    svg.append("line").attr("x1", lx).attr("x2", lx + 10).attr("y1", y(data.nationalIndexed[k].at(-1))).attr("y2", y(yEnd[i])).attr("stroke", c).attr("stroke-width", 0.8);
    svg.append("text").attr("class", "drug-label").attr("x", lx + 13).attr("y", y(yEnd[i])).attr("dy", "0.32em").attr("fill", c)
      .text(`${name} ${pctStr(data.nationalPeak[k].pctChange)}`);
  });

  // peak callouts for the two drugs that peaked at different times
  const her = data.nationalPeak.heroin, syn = data.nationalPeak.synthetic;
  const callout = (key, c, textY, anchor, text) => {
    const pk = data.nationalPeak[key], cx = x(X[pk.peakIdx]);
    svg.append("line").attr("class", "leader").attr("x1", cx).attr("x2", cx).attr("y1", textY + 3).attr("y2", y(100) - 5);
    svg.append("circle").attr("r", 3.5).attr("fill", c).attr("cx", cx).attr("cy", y(100));
    svg.append("text").attr("class", "chart-note halo").style("font-weight", 600).style("fill", c)
      .attr("x", cx).attr("y", textY).attr("text-anchor", anchor).text(text);
  };
  callout("heroin", "#56b4e9", 16, "start",
    `Heroin peaked in ${P[her.peakIdx].slice(0, 4)}, ${Math.round((syn.peakIdx - her.peakIdx) / 12)} years before fentanyl`);
  callout("synthetic", "#e69f00", 34, "end",
    syn.peakIdx === NAT.peakIdx ? `Fentanyl and the total peaked together, ${monthYear(syn.peakIdx)}` : `Fentanyl peaked ${monthYear(syn.peakIdx)}`);

  const legend = d3.select("#drug-legend");
  spec.forEach(([, name, c]) => {
    const item = legend.append("span");
    item.append("span").attr("class", "swatch").style("background", c);
    item.append("span").text(name);
  });
}

// ---------------------------------------------------------------- Act 3: map + pick-your-state
const features = topojson.feature(us, us.objects.states).features;
const borders = topojson.mesh(us, us.objects.states, (a, b) => a !== b);
const geoPath = d3.geoPath();

function renderMap() {
  const svg = d3.select("#map");
  svg.append("g").selectAll("path.state").data(features).join("path")
    .attr("class", "state")
    .attr("d", geoPath)
    .attr("fill", (f) => mapFill(nm(f)))
    .call(mapEvents);
  svg.append("path").datum(borders).attr("class", "borders").attr("d", geoPath);
  svg.append("path").attr("class", "brush-outline");
  const dc = features.find((f) => f.properties.name === "District of Columbia");
  if (dc) {
    const [cx, cy] = geoPath.centroid(dc), bx = cx + 78, by = cy + 28;
    svg.append("line").attr("class", "leader").attr("x1", cx).attr("y1", cy).attr("x2", bx - 11).attr("y2", by - 5);
    svg.append("circle").datum(dc).attr("class", "state dc-callout").attr("cx", bx).attr("cy", by).attr("r", 13)
      .attr("fill", mapFill(nm(dc))).call(mapEvents);
    svg.append("text").attr("class", "dc-label").attr("x", bx).attr("y", by + 30).attr("text-anchor", "middle").text("D.C.");
  }
  svg.append("path").attr("class", "sel-outline");
}

function mapEvents(sel) {
  return sel
    .on("mousemove", (event, f) => {
      const name = f.properties.name, st = data.statePeak[name];
      const chg = st && (st.pctChange === 0 ? "at its peak" : pctStr(st.pctChange) + " from peak");
      showTip(event, `<strong>${name}</strong><br>` + (!st ? "no comparable value"
        : mapMetric === "rate"
          ? `${fmtRate(st.rateNow)} per 100k now<br><span class="tt-sub">${chg}, peaked ${yearEnding(st.peakIdx)}</span>`
          : `${chg}<br><span class="tt-sub">${fmtRate(st.rateNow)} per 100k now, peaked ${yearEnding(st.peakIdx)}</span>`));
    })
    .on("mouseleave", hideTip)
    .on("mouseenter.link", (e, f) => previewState(nm(f)))
    .on("mouseleave.link", () => previewState(null))
    .on("click.link", (e, f) => selectState(nm(f)));
}

function changeLegend(box, gid) {
  box.selectAll("*").remove();
  box.append("div").attr("class", "axis-label").text("Change from the state's own peak");
  const svg = box.append("svg").attr("viewBox", "0 0 260 34");
  const grad = svg.append("defs").append("linearGradient").attr("id", gid);
  d3.range(8).forEach((k) => grad.append("stop").attr("offset", `${(k / 7) * 100}%`).attr("stop-color", shade(-70 + (70 * k) / 7)));
  svg.append("rect").attr("x", 0).attr("y", 4).attr("width", 150).attr("height", 10).attr("fill", `url(#${gid})`);
  [[0, "start", `${MINUS}70%`], [75, "middle", `${MINUS}35%`], [150, "end", "0%"]].forEach(([tx, anchor, t]) =>
    svg.append("text").attr("class", "axis-label").attr("x", tx).attr("y", 27).attr("text-anchor", anchor).text(t));
  svg.append("rect").attr("x", 172).attr("y", 4).attr("width", 10).attr("height", 10).attr("fill", ORANGE);
  svg.append("text").attr("class", "axis-label").attr("x", 188).attr("y", 13).text("still at its peak");
}

function rateLegend(box) {
  box.selectAll("*").remove();
  box.append("div").attr("class", "axis-label").text(`Deaths per 100,000, ${yearEnding(LAST)}`);
  const svg = box.append("svg").attr("viewBox", "0 0 260 34");
  const grad = svg.append("defs").append("linearGradient").attr("id", "rate-grad");
  d3.range(8).forEach((k) => grad.append("stop").attr("offset", `${(k / 7) * 100}%`).attr("stop-color", rateShade(RATE_LO + ((RATE_HI - RATE_LO) * k) / 7)));
  svg.append("rect").attr("x", 0).attr("y", 4).attr("width", 150).attr("height", 10).attr("fill", "url(#rate-grad)");
  [[0, "start", RATE_LO], [75, "middle", (RATE_LO + RATE_HI) / 2], [150, "end", RATE_HI]].forEach(([tx, a, t]) =>
    svg.append("text").attr("class", "axis-label").attr("x", tx).attr("y", 27).attr("text-anchor", a).text(t));
  const ux = (150 * (NAT.rateNow - RATE_LO)) / (RATE_HI - RATE_LO);
  svg.append("line").attr("x1", ux).attr("x2", ux).attr("y1", 1).attr("y2", 17).attr("stroke", "#555").attr("stroke-width", 1.4);
  svg.append("line").attr("x1", 166).attr("x2", 166).attr("y1", 4).attr("y2", 14).attr("stroke", "#555").attr("stroke-width", 1.4);
  svg.append("text").attr("class", "axis-label").attr("x", 172).attr("y", 13).text(`U.S. ${fmtRate(NAT.rateNow)}`);
}

function shadeLegends() {
  d3.selectAll(".shade-legend").each(function (_, i) { changeLegend(d3.select(this), `shade-grad-${i}`); });
}

function mapLegend() {
  const box = d3.select("#map-legend");
  if (box.empty()) return;
  mapMetric === "rate" ? rateLegend(box) : changeLegend(box, "shade-grad-0");
}

function setMetric(metric, animate = true) {
  mapMetric = metric === "rate" ? "rate" : "change";
  const s = d3.selectAll("#map .state");
  (animate && !REDUCED ? s.transition("metric").duration(600) : s.interrupt("metric")).attr("fill", (f) => mapFill(nm(f)));
  mapLegend(); mapText();
}

function mapText() {
  const rate = mapMetric === "rate", pct = (n) => Math.abs(rnd(data.statePeak[n].pctChange)) + "%";
  d3.select("#map").attr("aria-label", rate ? "U.S. map shaded by each state's death rate now" : "U.S. map shaded by change from each state's peak");
  d3.select("#map-caption").text(rate
    ? `Darker means a higher death rate in the ${yearEnding(LAST)}. The black outline is the state you picked.`
    : "Darker blue means a larger drop from that state's own peak. Orange: still at its peak. The black outline is the state you picked.");
  const top = BY_DROP[0], k = HIGH_STILL.length;
  let html;
  if (!k) html = rate ? "Darker states have a higher death rate now." : "Switch to the death rate now to see where each state ended up.";
  else if (!rate) html = `${joinNames(HIGH_STILL)} ${k === 1 ? "is" : k === 2 ? "are both" : "are all"} down more than half from ${k === 1 ? "its peak" : "their peaks"} (${joinNames(HIGH_STILL.map(pct))}). Switch to the death rate now to see where that leaves them.`;
  else {
    const rk = (n) => RATE_RANK(n) === 1 ? "the highest" : `the ${ord(RATE_RANK(n))} highest`;
    html = "<b>A steep fall is not a low rate.</b> " + HIGH_STILL.map((n, i) => {
      const v = data.statePeak[n];
      return i === 0
        ? `${n} is down ${pct(n)} from its peak, and its death rate now, ${fmtRate(v.rateNow)} per 100k, is ${rk(n)} of the ${ENTRIES.length}.`
        : `${n} is down ${pct(n)}, and its rate, ${fmtRate(v.rateNow)}, is ${rk(n)}.`;
    }).join(" ") +
      (top[1].rateNow < NAT.rateNow ? ` ${top[0]} fell the most and is now below the U.S. rate (${fmtRate(top[1].rateNow)} vs ${fmtRate(NAT.rateNow)}).` : "");
  }
  d3.select("#map-readout").html(html);
}

function stateFocus() {
  const name = selected;
  const sp = data.statePeak[name];
  const W = 440, H = 300, m = { top: 18, right: 34, bottom: 28, left: 46 };
  const svg = d3.select("#chart-state");
  if (svg.empty()) return;
  svg.selectAll("*").remove();
  const sState = data.rate.total[name];
  const sNat = data.nationalRate.total;
  const x = d3.scaleLinear().domain([X_MIN, X_MAX]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, d3.max([...sState, ...sNat].filter((v) => v != null)) * 1.08]).nice().range([H - m.bottom, m.top]);

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).tickValues(d3.range(2016, 2027, 2)).tickFormat(d3.format("d")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5));
  svg.append("text").attr("class", "axis-label").attr("transform", `translate(12,${(m.top + H - m.bottom) / 2}) rotate(-90)`).attr("text-anchor", "middle").text("deaths per 100k");

  const line = d3.line().defined((d) => d.v != null).x((d) => x(d.x)).y((d) => y(d.v));
  svg.append("path").datum(sNat.map((v, i) => ({ x: X[i], v }))).attr("class", "nat-line").attr("d", line);
  const usBelow = sState.at(-1) >= sNat.at(-1);
  svg.append("text").attr("class", "axis-label halo").attr("x", x(X_MAX)).attr("y", y(sNat.at(-1)))
    .attr("dy", usBelow ? "1.2em" : "-0.6em").attr("text-anchor", "end").text("U.S.");
  svg.append("path").datum(sState.map((v, i) => ({ x: X[i], v }))).attr("class", "state-line").attr("d", line);

  if (sp) {
    svg.append("circle").attr("class", "peak-mark").attr("r", 4.5).attr("cx", x(X[sp.peakIdx])).attr("cy", y(sp.ratePeak));
    svg.append("text").attr("class", "axis-label").attr("x", x(X[sp.peakIdx])).attr("y", y(sp.ratePeak)).attr("dy", -8)
      .attr("text-anchor", "middle").text("peak");
  }

  d3.select("#focus-readout").html(
    sp
      ? `<b>${name}</b> peaked at ${fmtRate(sp.ratePeak)} per 100k (${yearEnding(sp.peakIdx)}) and is now ${fmtRate(sp.rateNow)}, ` +
        `${sp.pctChange === 0 ? "still at its peak" : "down " + Math.abs(rnd(sp.pctChange)) + "%"}. ` +
        `The U.S. is at ${fmtRate(NAT.rateNow)}, down ${Math.abs(rnd(NAT.pctChange))}% from ${fmtRate(NAT.ratePeak)}.`
      : `<b>${name}</b>: no peak comparison in this build.`
  );
}

function statePicker() {
  const sel = d3.select("#state-pick");
  sel.selectAll("option").data(Object.keys(data.statePeak).sort()).join("option").attr("value", (d) => d).text((d) => d);
  sel.property("value", selected).on("change", (e) => selectState(e.target.value));
}

// ---------------------------------------------------------------- selection core
function selectState(name) {
  if (!data.statePeak[name]) return;
  selected = name; preview = null;
  d3.select("#state-pick").property("value", name);
  stateFocus(); updateReadouts(); updateYourState(); highlight();
  d3.selectAll("#chart-timing .timing-dot.is-sel, #chart-spread .spread-dot.is-sel").raise();
}
function previewState(name) {
  if (name && !data.statePeak[name]) name = null;
  if (name === preview) return;
  preview = name; highlight();
}
function highlight() {
  d3.selectAll(".linked").classed("previewing", !!preview && preview !== selected);
  d3.selectAll("#map .state, .lk")
    .classed("is-sel", (d) => nm(d) === selected)
    .classed("is-prev", (d) => !!preview && nm(d) === preview);
  d3.select("#map .sel-outline").attr("d", geoPath(features.find((f) => f.properties.name === selected)));
  d3.selectAll("#chart-timing .timing-dot")
    .attr("r", (d) => nm(d) === selected ? 7 : nm(d) === preview ? 6 : 4.5);
  d3.selectAll("#chart-spread .spread-dot")
    .attr("r", (d) => nm(d) === selected ? 7 : nm(d) === preview ? 6.5 : 5.5);
  drawSlopeFg(); drawTimingLabels(); drawSpreadLabels();
  applyBrush();
}

// ---------------------------------------------------------------- brush on the peak-timing chart
const BRUSH_MARKS = "#map .state, #chart-timing .timing-dot, #chart-timing .loc-state, #chart-spread .spread-dot, #chart-slope .slope-bg, #chart-slope .slope-fg .lk";
let outlineKey = null;

function setBrush(sel) {
  if (!sel) { brushed = null; brushIdx = null; }
  else {
    const toIdx = (px) => (timing.x.invert(px) - X[0]) * 12;
    // lo may be LAST+1 when the brush sits right of the last month; that deliberately falls into the lo > hi
    // ("in that window") branch of updateBrushReadout, so do not clamp lo to LAST.
    const lo = Math.max(0, Math.ceil(toIdx(sel[0]) - 1e-6)), hi = Math.min(LAST, Math.floor(toIdx(sel[1]) + 1e-6));
    brushIdx = [lo, hi];
    brushed = new Set(ENTRIES.filter(([, v]) => v.peakIdx >= lo && v.peakIdx <= hi).map(([n]) => n));
  }
  applyBrush(); updateBrushReadout();
  const key = brushed && brushed.size ? [...brushed].sort().join("|") : "";
  if (key !== outlineKey) {
    outlineKey = key;
    const d = key ? geoPath(topojson.merge(us, us.objects.states.geometries.filter((g) => brushed.has(g.properties.name)))) : null;
    d3.selectAll(".brush-outline").attr("d", d);
  }
}

function applyBrush() {
  const on = !!brushed;
  d3.selectAll("#map, #chart-timing, #chart-spread, #chart-slope").classed("brushing", on);
  d3.selectAll(BRUSH_MARKS).classed("is-out", (d) => on && !brushed.has(nm(d)));
  d3.select("#timing-inset-caption").text(on ? "where the brushed states are" : "brush the chart to see where states peaked");
  if (on) d3.selectAll("#chart-slope .slope-bg").filter((d) => brushed.has(d[0])).raise();
}

function updateBrushReadout() {
  const box = d3.select("#brush-readout"), notes = d3.selectAll(".brush-note");
  if (box.empty()) return;
  const clear = `<button type="button" class="linklike" data-brush="clear">Clear the brush</button>`;
  if (!brushed) {
    box.html(`No window picked. All ${ENTRIES.length} states are shown.`);
    notes.attr("hidden", true).html(""); return;
  }
  const [lo, hi] = brushIdx, n = brushed.size, names = [...brushed].sort();
  const win = lo > hi ? "in that window" : lo === hi ? `in ${monthYear(lo)}` : `between ${monthYear(lo)} and ${monthYear(hi)}`;
  const usChg = `U.S. ${pctStr(NAT.pctChange)}`, usRate = `U.S. ${fmtRate(NAT.rateNow)}`;
  const mine = `<b>${selected}</b> is ${brushed.has(selected) ? "" : "not "}one of them.`;
  let html;
  if (n === 0) html = `No state peaked ${win}. Drag a wider window. ${clear}`;
  else if (n === 1) {
    const v = data.statePeak[names[0]];
    html = `<b>1 state</b> peaked ${win}: ${names[0]}. ` +
      (v.pctChange === 0 ? `It is still at its peak (${usChg}). ` : `Change from peak ${pctStr(v.pctChange)} (${usChg}). `) +
      `Rate now ${fmtRate(v.rateNow)} per 100k (${usRate}). ` +
      (names[0] === selected ? "" : `<b>${selected}</b> is not that state. `) + clear;
  } else {
    const vs = names.map((k) => data.statePeak[k]);
    html = `<b>${n} states</b> peaked ${win}${n <= 10 ? ": " + joinNames(names) : ""}. ` +
      `Median change from peak ${pctStr(d3.median(vs, (v) => v.pctChange))} (all ${ENTRIES.length}: ${pctStr(MED_ALL_CHG)}). ` +
      `Median rate now ${fmtRate(d3.median(vs, (v) => v.rateNow))} per 100k (all ${ENTRIES.length}: ${fmtRate(MED_ALL_RATE)}). ${mine} ` +
      `<a href="#act-map">See them on the map</a>. ${clear}`;
  }
  box.html(html);
  notes.attr("hidden", null).html(n === 0
    ? `No state is in the window you brushed in the peak timing chart, so every state here is grayed out. ${clear}`
    : `Only the ${n} state${n === 1 ? "" : "s"} you brushed in the peak timing chart ${n === 1 ? "is" : "are"} highlighted here. The rest are grayed out. ${clear}`);
}

function brushPreset(kind) {
  const { x, W, m, brush, gBrush } = timing;
  if (!brush) return;
  const half = 1 / 24;
  const range = kind === "early" ? [x(2017 - half), x(2022 - half)] : kind === "late" ? [x(2024 - half), W - m.right] : null;
  (range && !REDUCED ? gBrush.transition().duration(500) : gBrush).call(brush.move, range);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-brush]"); if (!b) return;
  const act = b.closest(".act");
  brushPreset(b.dataset.brush);
  if (!b.isConnected && act) { const h = act.querySelector("h2"); if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); } }
});

function updateReadouts() {
  const v = data.statePeak[selected], n = `<b>${selected}</b>`;
  const rank = RANK.get(selected);
  d3.select("#slope-readout").html(
    `${n}: ${fmtRate(v.ratePeak)} per 100k at its peak, ${fmtRate(v.rateNow)} now, ` +
    `${v.pctChange === 0 ? "still at its peak" : "down " + Math.abs(rnd(v.pctChange)) + "%"}. Rank ${rank} of ${ENTRIES.length} by size of drop.`);

  const months = v.peakIdx - NAT.peakIdx;
  d3.select("#timing-readout").html(
    v.pctChange === 0
      ? `${n} has not come down yet. Its latest 12-month total is its highest.`
      : months === 0
        ? `${n} peaked in the ${yearEnding(v.peakIdx)}, in the same month as the U.S. peak.`
        : `${n} peaked in the ${yearEnding(v.peakIdx)}, ${Math.abs(months)} month${Math.abs(months) === 1 ? "" : "s"} ${months < 0 ? "before" : "after"} the U.S. peak.`);

  const diff = Math.abs(rnd(v.pctChange)) - Math.abs(rnd(NAT.pctChange));
  d3.select("#spread-readout").html(
    v.pctChange === 0
      ? `${n} is at its peak, while the U.S. is down ${Math.abs(rnd(NAT.pctChange))}%.`
      : `${n} is down ${Math.abs(rnd(v.pctChange))}%, ` +
        (diff === 0 ? "the same as the U.S." : `${Math.abs(diff)} percentage points ${diff > 0 ? "more" : "less"} than the U.S.`));
  updateBrushReadout();
}

// ---------------------------------------------------------------- Act 4: slope chart
const slope = {};

function slopeChart() {
  const W = 900, H = 460, m = { top: 30, bottom: 24 };
  const axisX = 64, xL = 230, xR = 640;
  const svg = d3.select("#chart-slope");
  if (svg.empty()) return;
  svg.classed("linked", true);
  const y = d3.scaleLinear().domain([0, d3.max(ENTRIES, ([, v]) => v.ratePeak) * 1.05]).nice().range([H - m.bottom, m.top]);
  Object.assign(slope, { y, xL, xR });

  svg.append("g").attr("class", "axis").attr("transform", `translate(${axisX},0)`)
    .call(d3.axisLeft(y).ticks(6))
    .call((g) => g.selectAll(".tick line").clone().attr("x2", xR - axisX).attr("class", "gridline"));
  svg.append("text").attr("class", "axis-label").attr("transform", `translate(18,${(m.top + H - m.bottom) / 2}) rotate(-90)`).attr("text-anchor", "middle").text("deaths per 100k");
  svg.append("text").attr("class", "axis-label").attr("x", xL).attr("y", 18).attr("text-anchor", "middle").text("at each state's peak");
  svg.append("text").attr("class", "axis-label").attr("x", xR).attr("y", 18).attr("text-anchor", "middle").text(`now (${yearEnding(LAST)})`);

  svg.append("g").attr("class", "slope-bgs").selectAll("line.slope-bg").data(ENTRIES, (d) => d[0]).join("line")
    .attr("class", "slope-bg")
    .attr("x1", xL).attr("y1", ([, v]) => y(v.ratePeak)).attr("x2", xR).attr("y2", ([, v]) => y(v.rateNow));

  svg.append("line").attr("class", "ref-line").attr("x1", xL).attr("x2", xR).attr("y1", y(NAT.ratePeak)).attr("y2", y(NAT.ratePeak));
  svg.append("line").attr("class", "slope-us").attr("x1", xL).attr("y1", y(NAT.ratePeak)).attr("x2", xR).attr("y2", y(NAT.rateNow));

  svg.append("g").attr("class", "slope-fg");

  const note = svg.append("g");
  const noteRow = (yy, text, bold) => note.append("text").attr("class", "chart-note halo").style("font-weight", bold ? 700 : null)
    .attr("x", xR - 4).attr("y", yy).attr("text-anchor", "end").text(text);
  noteRow(44, "A steep fall is not a low rate.", true);
  if (HIGH_STILL.length) {
    noteRow(58, joinNames(HIGH_STILL));
    noteRow(72, "fell by more than half and are still");
    noteRow(86, `above the U.S. rate at its peak (${fmtRate(NAT.ratePeak)}).`);
  }

  svg.append("g").attr("class", "slope-hits").selectAll("line.slope-hit").data(ENTRIES, (d) => d[0]).join("line")
    .attr("class", "slope-hit")
    .attr("x1", xL).attr("y1", ([, v]) => y(v.ratePeak)).attr("x2", xR).attr("y2", ([, v]) => y(v.rateNow))
    .call(link)
    .on("mousemove", (event, [name, v]) => showTip(event, stateTip(name, v)))
    .on("mouseleave", hideTip);
}

function drawSlopeFg() {
  const g = d3.select("#chart-slope .slope-fg");
  if (g.empty()) return;
  g.selectAll("*").remove();
  const { y, xL, xR } = slope;
  const names = [...new Set([...DROPS.map((d) => d[0]), ...ENTRIES.filter((d) => d[1].pctChange === 0).map((d) => d[0]), selected, preview].filter(Boolean))];
  const items = names.map((name) => ({ name, v: data.statePeak[name] }));
  const colour = ({ name, v }) => name === selected ? INK : name === preview ? "#555" : v.pctChange === 0 ? ORANGE : BLUE;

  // stagger first, then draw each item's own labels inside its g.lk so they fade with the line
  const usR = [{ key: "__us_now", ty: y(NAT.rateNow), y: y(NAT.rateNow), text: `U.S. ${pctStr(NAT.pctChange)}`, fill: INK },
    { key: "__us_peak", ty: y(NAT.ratePeak), y: y(NAT.ratePeak), text: "U.S. rate at its peak", fill: GRAY }];
  const usL = [{ key: "__us_left", ty: y(NAT.ratePeak), y: y(NAT.ratePeak), text: `U.S. ${fmtRate(NAT.ratePeak)}`, fill: INK }];
  const right = stagger([...items.map((it) => ({ key: it.name, ty: y(it.v.rateNow), y: y(it.v.rateNow) })), ...usR], 13);
  const left = stagger([...items.map((it) => ({ key: it.name, ty: y(it.v.ratePeak), y: y(it.v.ratePeak) })), ...usL], 12);
  const rPos = new Map(right.map((d) => [d.key, d])), lPos = new Map(left.map((d) => [d.key, d]));

  [...right.filter((d) => d.text), ...left.filter((d) => d.text)].forEach((d) => {
    const isR = right.includes(d);
    if (Math.abs(d.y - d.ty) > 2) g.append("line").attr("class", "leader")
      .attr("x1", isR ? xR + 3 : xL - 3).attr("y1", d.ty).attr("x2", isR ? xR + 9 : xL - 9).attr("y2", d.y);
    g.append("text").attr("class", "slope-label halo").attr("fill", d.fill).attr("x", isR ? xR + 12 : xL - 12).attr("y", d.y)
      .attr("dy", "0.32em").attr("text-anchor", isR ? null : "end").text(d.text);
  });

  items.forEach((it) => {
    const { name, v } = it, c = colour(it), isSel = name === selected;
    const lk = g.append("g").datum([name, v]).attr("class", "lk")
      .classed("is-sel", isSel).classed("is-prev", !!preview && name === preview)
      .classed("is-out", !!brushed && !brushed.has(name));
    lk.append("line").attr("class", "slope-hi").attr("stroke", c).style("stroke-width", isSel ? 3.2 : 2.4)
      .attr("x1", xL).attr("y1", y(v.ratePeak)).attr("x2", xR).attr("y2", y(v.rateNow));
    lk.append("circle").attr("class", "slope-dot").attr("fill", c).attr("r", 3.5).attr("cx", xL).attr("cy", y(v.ratePeak));
    lk.append("circle").attr("class", "slope-dot").attr("fill", c).attr("r", 3.5).attr("cx", xR).attr("cy", y(v.rateNow));
    const r = rPos.get(name), l = lPos.get(name);
    if (Math.abs(r.y - r.ty) > 2) lk.append("line").attr("class", "leader").attr("x1", xR + 3).attr("y1", r.ty).attr("x2", xR + 9).attr("y2", r.y);
    lk.append("text").attr("class", "slope-label halo").attr("fill", c).style("font-size", isSel ? "11.5px" : null)
      .style("font-weight", isSel ? 700 : null).attr("x", xR + 12).attr("y", r.y).attr("dy", "0.32em").text(stateLabel(name, v));
    if (Math.abs(l.y - l.ty) > 2) lk.append("line").attr("class", "leader").attr("x1", xL - 3).attr("y1", l.ty).attr("x2", xL - 9).attr("y2", l.y);
    lk.append("text").attr("class", "slope-label halo").attr("fill", c).attr("x", xL - 12).attr("y", l.y).attr("dy", "0.32em")
      .attr("text-anchor", "end").text(fmtRate(v.ratePeak));
  });
}

// ---------------------------------------------------------------- Act 5: small multiples
const MINI = { W: 170, H: 78, m: { top: 8, right: 8, bottom: 6, left: 8 }, yMax: d3.max(ENTRIES, ([, v]) => v.ratePeak) };

function drawMini(div, name, v) {
  const { W, H, m, yMax } = MINI;
  div.append("h4").text(name);
  div.append("div").attr("class", "sub").html(`${v.pctChange === 0 ? "at its peak" : pctStr(v.pctChange)} &middot; peak ${P[v.peakIdx].slice(0, 4)}`);
  const svg = div.append("svg").attr("viewBox", `0 0 ${W} ${H}`);
  const x = d3.scaleLinear().domain([X_MIN, X_MAX]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, yMax]).range([H - m.bottom, m.top]);
  const line = d3.line().defined((d) => d.v != null).x((d) => x(d.x)).y((d) => y(d.v));
  svg.append("path").datum(data.nationalRate.total.map((val, i) => ({ x: X[i], v: val }))).attr("class", "spark-us").attr("d", line);
  svg.append("path").datum(data.rate.total[name].map((val, i) => ({ x: X[i], v: val }))).attr("class", "spark").attr("d", line);
  svg.append("circle").attr("class", "spark-dot").attr("r", 2.6).attr("cx", x(X[v.peakIdx])).attr("cy", y(v.ratePeak));
}

function smallMultiples() {
  const host = d3.select("#multiples");
  if (host.empty()) return;
  host.classed("linked", true);
  const row = (cls, rows) => rows.forEach(([name, v]) => {
    const div = host.append("div").attr("class", `mini ${cls}`).datum([name, v]).call(link);
    drawMini(div, name, v);
  });
  host.append("div").attr("class", "mini-row-label").text("Five largest drops from peak");
  row("mini-drop", DROPS);
  host.append("div").attr("class", "mini-row-label").text("Five closest to their peak");
  row("mini-high", HOLDOUTS);
  host.append("div").attr("class", "mini-row-label").text("Your state");
  host.append("div").attr("class", "mini mini-pick");
  host.append("div").attr("class", "mini-note");
}

function updateYourState() {
  const pick = d3.select("#multiples .mini-pick");
  if (pick.empty()) return;
  pick.selectAll("*").remove();
  const v = data.statePeak[selected];
  drawMini(pick, selected, v);
  const rank = RANK.get(selected), n = `<b>${selected}</b>`, tot = ENTRIES.length;
  let html;
  if (DROPS.some(([k]) => k === selected)) html = `${n} is one of the five largest drops, rank ${rank} of ${tot}.`;
  else if (HOLDOUTS.some(([k]) => k === selected)) html = `${n} is one of the five states closest to their peak.`;
  else {
    // one decimal only when the selected state's rounded value would tie the threshold's
    const thr = (edge) => {
      const e = edge[1].pctChange;
      return Math.abs(rnd(v.pctChange)) === Math.abs(rnd(e)) ? Math.abs(e).toFixed(1) : String(Math.abs(rnd(e)));
    };
    html = `${n} ranks ${rank} of ${tot} by size of drop, ` +
      `${v.pctChange === 0 ? "still at its peak" : `down ${Math.abs(rnd(v.pctChange))}% from its ${P[v.peakIdx].slice(0, 4)} peak`}. ` +
      `The five largest drops are all down at least ${thr(DROPS[4])}%. ` +
      `The five closest to peak are all within ${thr(HOLDOUTS[4])}%.`;
  }
  d3.select("#multiples .mini-note").html(html + " The dashed line is the U.S. rate.");
}

// ---------------------------------------------------------------- Act 6: peak timing
const timing = {};

function peakTiming() {
  const W = 900, H = 360, m = { top: 40, right: 30, bottom: 40, left: 54 };
  const svg = d3.select("#chart-timing");
  if (svg.empty()) return;
  svg.classed("linked", true);
  const x = d3.scaleLinear().domain([2016.5, X_MAX]).range([m.left, W - m.right]);
  const y = d3.scaleLinear().domain([0, d3.max(ENTRIES, ([, v]) => v.ratePeak) * 1.05]).nice().range([H - m.bottom, m.top]);
  Object.assign(timing, { x, y, W, H, m });
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).tickValues(d3.range(2017, 2027)).tickFormat(d3.format("d")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(6));
  svg.append("text").attr("class", "axis-label").attr("transform", `translate(14,${(m.top + H - m.bottom) / 2}) rotate(-90)`).attr("text-anchor", "middle").text("death rate per 100k at peak");
  svg.append("text").attr("class", "axis-label").attr("x", (m.left + W - m.right) / 2).attr("y", H - 4).attr("text-anchor", "middle").text("month the state peaked");

  const xN = x(X[NAT.peakIdx]);
  svg.append("line").attr("class", "slope-us").style("pointer-events", "none").attr("x1", xN).attr("x2", xN).attr("y1", 32).attr("y2", H - m.bottom);
  const tnote = (yy, anchor, dx, text, bold) => svg.append("text").attr("class", "chart-note halo").style("font-weight", bold ? 700 : null)
    .attr("x", xN + dx).attr("y", yy).attr("text-anchor", anchor).text(text);
  tnote(14, "middle", 0, `U.S. peak, ${monthYear(NAT.peakIdx)}`, true);
  tnote(28, "end", -8, `${N_EARLY} states peaked by then`);
  tnote(28, "start", 8, `${N_LATE} peaked later`);

  const loc = svg.append("g").attr("class", "timing-locator").attr("transform", "translate(62,46) scale(0.21)");
  loc.selectAll("path").data(features).join("path").attr("class", "loc-state").attr("d", geoPath)
    .attr("fill", (f) => { const st = data.statePeak[nm(f)]; return st ? (st.pctChange === 0 ? ORANGE : shade(st.pctChange)) : "#eee"; });
  loc.append("path").attr("class", "brush-outline");
  svg.append("text").attr("class", "axis-label").attr("x", 62).attr("y", 42).style("pointer-events", "none").attr("id", "timing-inset-caption").text("brush the chart to see where states peaked");

  let liveHadBrush = false;
  const brush = d3.brushX()
    .extent([[m.left, m.top + 6], [W - m.right, H - m.bottom]])
    .touchable(() => false)
    .on("start.drag", () => svg.classed("brush-dragging", true))
    .on("end.drag", () => svg.classed("brush-dragging", false))
    .on("brush.set", ({ selection }) => setBrush(selection))
    .on("end.set", ({ selection }) => {
      setBrush(selection);
      const has = !!selection;
      if (has || liveHadBrush) {
        const c = d3.select("#brush-readout").node().cloneNode(true);
        c.querySelectorAll("button, a").forEach((e) => e.remove());
        d3.select("#brush-live").text(c.textContent.replace(/\s*\.(\s*\.)+/g, ".").replace(/\s+/g, " ").trim());
      }
      liveHadBrush = has;
    });
  const gBrush = svg.append("g").attr("class", "timing-brush").call(brush);
  Object.assign(timing, { brush, gBrush });

  svg.append("g").attr("class", "timing-dots").selectAll("circle").data(ENTRIES).join("circle")
    .attr("class", "timing-dot")
    .attr("cx", ([, v]) => x(xOf(v.peakIdx)))
    .attr("cy", ([, v]) => y(v.ratePeak))
    .attr("r", 4.5)
    .attr("fill", ([, v]) => (v.pctChange === 0 ? ORANGE : shade(v.pctChange)))
    .call(link)
    .on("mousemove", (event, [name, v]) => showTip(event, `<strong>${name}</strong><br>peaked ${yearEnding(v.peakIdx)}<br><span class="tt-sub">${fmtRate(v.ratePeak)} per 100k, ${v.pctChange === 0 ? "at its peak now" : pctStr(v.pctChange) + " since"}</span>`))
    .on("mouseleave", hideTip);

  svg.append("g").attr("class", "timing-labels");
}

function drawTimingLabels() {
  const g = d3.select("#chart-timing .timing-labels");
  if (g.empty()) return;
  g.selectAll("*").remove();
  const { x, y, W } = timing;
  const anchors = new Map(); // name -> { text, dy }
  const add = (name, text, dy) => { if (name && !anchors.has(name)) anchors.set(name, { text, dy }); };
  const first = d3.least(ENTRIES, ([, v]) => v.peakIdx)[0], tallest = d3.greatest(ENTRIES, ([, v]) => v.ratePeak)[0];
  add(first, `${first}, first to peak`);
  add(tallest, tallest);
  add(BY_DROP[0][0], stateLabel(...BY_DROP[0]), 14);
  ENTRIES.filter(([, v]) => v.pctChange === 0).forEach(([n, v]) => add(n, stateLabel(n, v), 14));
  add(selected, selected);
  if (preview && preview !== selected) add(preview, preview);
  const boxes = [];
  const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (const [name, { text, dy }] of anchors) {
    const v = data.statePeak[name];
    const cx = x(xOf(v.peakIdx)), cy = y(v.ratePeak);
    const end = cx > W - 170, d0 = dy ?? -8, d1 = d0 === 14 ? -8 : 14;
    const t = g.append("text").attr("class", "slope-label halo").attr("fill", INK)
      .style("font-weight", name === selected ? 700 : null).text(text);
    let bb;
    for (const [e, d] of [[end, d0], [!end, d0], [end, d1], [!end, d1]]) {
      t.attr("text-anchor", e ? "end" : "start").attr("x", cx + (e ? -8 : 8)).attr("y", cy + d);
      bb = t.node().getBBox();
      if (bb.x >= timing.m.left && bb.x + bb.width <= W && !boxes.some((b) => hit(bb, b))) break;
    }
    boxes.push(bb);
  }
}

// ---------------------------------------------------------------- Takeaway: change-from-peak dot strip
const spread = { pts: [] };

function spreadChart() {
  const svg = d3.select("#chart-spread");
  if (svg.empty()) return;
  const W = 900, H = 190, m = { top: 46, right: 40, bottom: 40, left: 40 }, r = 5.5;
  svg.classed("linked", true);
  const x = d3.scaleLinear().domain([-72, 3]).range([m.left, W - m.right]);
  Object.assign(spread, { x, W, H, m, r });

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).tickValues(d3.range(-70, 1, 10)).tickFormat(pctStr));
  svg.append("text").attr("class", "axis-label").attr("x", (m.left + W - m.right) / 2).attr("y", H - 6).attr("text-anchor", "middle")
    .text("change from the state's own peak");

  // dodge: lowest level with no dot within 2r+1 px in x
  const levels = [];
  spread.pts = BY_DROP.map(([name, v]) => {
    const cx = x(v.pctChange);
    let k = 0;
    while ((levels[k] ??= []).some((px) => Math.abs(px - cx) < 2 * r + 1)) k++;
    levels[k].push(cx);
    return { name, v, cx, cy: (H - m.bottom - r - 2) - k * (2 * r + 1) };
  });

  const xN = x(NAT.pctChange);
  svg.append("line").attr("class", "slope-us").attr("x1", xN).attr("x2", xN).attr("y1", 32).attr("y2", H - m.bottom);
  svg.append("text").attr("class", "chart-note halo").style("font-weight", 700).attr("x", xN).attr("y", 26)
    .attr("text-anchor", "middle").text(`U.S. ${pctStr(NAT.pctChange)}`);

  svg.append("g").attr("class", "spread-dots").selectAll("circle").data(spread.pts).join("circle")
    .attr("class", "spread-dot")
    .attr("cx", (d) => d.cx).attr("cy", (d) => d.cy).attr("r", r)
    .attr("fill", (d) => (d.v.pctChange === 0 ? ORANGE : shade(d.v.pctChange)))
    .datum((d) => [d.name, d.v])
    .call(link)
    .on("mousemove", (event, [name, v]) => showTip(event, stateTip(name, v)))
    .on("mouseleave", hideTip);

  svg.append("g").attr("class", "spread-labels");
}

function drawSpreadLabels() {
  const g = d3.select("#chart-spread .spread-labels");
  if (g.empty()) return;
  g.selectAll("*").remove();
  const { x, W, m } = spread;
  const lanes = new Map(); // name -> label y, highest-priority lane wins
  const place = (name, yy) => { if (name && !lanes.has(name)) lanes.set(name, yy); };
  place(BY_DROP[0][0], 74); place(BY_DROP.at(-1)[0], 74);
  place(selected, 58);
  place(preview, 44);
  const placed = [...lanes].map(([name, ly]) => ({ name, ly, p: spread.pts.find((q) => q.name === name) }));
  // all leaders first, then all texts, so text halos mask leaders
  for (const { name, ly, p } of placed) {
    const rad = name === selected ? 7 : name === preview ? 6.5 : 5.5;
    g.append("line").attr("class", "leader").attr("x1", p.cx).attr("y1", ly + 3).attr("x2", p.cx).attr("y2", p.cy - rad - 1);
  }
  for (const { name, ly, p } of placed) {
    const lx = Math.max(m.left + 70, Math.min(W - m.right - 70, p.cx));
    g.append("text").attr("class", "slope-label halo").attr("fill", INK).style("font-weight", name === selected ? 700 : null)
      .attr("text-anchor", "middle").attr("x", lx).attr("y", ly).text(stateLabel(name, p.v));
  }
}

// ---------------------------------------------------------------- prose numbers from data.json
function fillFacts() {
  const pctOf = (v) => Math.abs(rnd(v)) + "%";
  const k = (v) => fmtInt(Math.round(v / 1000) * 1000);
  const yr = (i) => P[i].slice(0, 4);
  const early = ENTRIES.filter(([, v]) => v.peakIdx <= NAT.peakIdx), late = ENTRIES.filter(([, v]) => v.peakIdx > NAT.peakIdx);
  const first = d3.least(ENTRIES, ([, v]) => v.peakIdx), lastPk = d3.greatest(ENTRIES, ([, v]) => v.peakIdx);
  const holdout = BY_DROP.at(-1)[0], maxDrop = BY_DROP[0];
  const hr = data.rate.total[holdout];
  const lowIdx = d3.range(NAT.peakIdx).reverse().find((i) => data.national.total[i] <= NAT.now);
  const near = ENTRIES.filter(([, v]) => v.pctChange > -10).map(([n]) => n).sort();
  const earlyHold = d3.greatest(early, ([, v]) => v.pctChange);
  const np = data.nationalPeak;
  const FACTS = {
    natPct: pctOf(NAT.pctChange),
    natPeakK: k(NAT.peak), natNowK: k(NAT.now),
    natMonths: String(LAST - NAT.peakIdx),
    natPeakLabel: monthYear(NAT.peakIdx),
    natLowSince: lowIdx == null ? "" : monthYear(lowIdx),
    natPeakRate: fmtRate(NAT.ratePeak),
    latestLabel: monthYear(LAST),
    nStates: String(ENTRIES.length),
    nBeyondNat: String(ENTRIES.filter(([, v]) => v.pctChange < NAT.pctChange).length),
    nNear: String(near.length), nearNames: joinNames(near),
    maxDropState: maxDrop[0], maxDropPct: pctOf(maxDrop[1].pctChange), maxDropYear: yr(maxDrop[1].peakIdx),
    holdout,
    holdoutYearPct: pctOf((hr.at(-1) / hr.at(-13) - 1) * 100),
    highStill: joinNames(HIGH_STILL),
    nAboveNatNow: String(ENTRIES.filter(([, v]) => v.rateNow > NAT.rateNow).length),
    firstPeakState: first[0], firstPeakYear: yr(first[1].peakIdx),
    peakSpanYears: String(Math.round((lastPk[1].peakIdx - first[1].peakIdx) / 12)),
    nEarly: String(early.length), nLate: String(late.length),
    medEarly: pctOf(d3.median(early, ([, v]) => v.pctChange)), medLate: pctOf(d3.median(late, ([, v]) => v.pctChange)),
    ...(earlyHold ? { earlyHoldout: earlyHold[0], earlyHoldoutPct: pctOf(earlyHold[1].pctChange), earlyHoldoutYear: yr(earlyHold[1].peakIdx) } : {}),
    nWithin6: String(ENTRIES.filter(([, v]) => Math.abs(v.peakIdx - NAT.peakIdx) <= 6).length),
    synPct: pctOf(np.synthetic.pctChange), synPeakYear: yr(np.synthetic.peakIdx),
    heroinPct: pctOf(np.heroin.pctChange), heroinPeakYear: yr(np.heroin.peakIdx),
    cocainePct: pctOf(np.cocaine.pctChange), psychostimPct: pctOf(np.psychostim.pctChange),
  };
  d3.selectAll("[data-fact]").each(function () {
    const key = this.dataset.fact;
    if (key in FACTS) this.textContent = FACTS[key];
    else if (!key.startsWith("earlyHoldout")) console.warn("unknown fact", key); // early-holdout facts are skipped when that group is empty
  });
  return FACTS;
}

// ---------------------------------------------------------------- go
fillFacts();
nationalTrend();
drugsIndexed();
renderMap();
shadeLegends();
d3.selectAll('input[name="map-metric"]').on("change", (e) => setMetric(e.target.value));
setMetric(document.querySelector('input[name="map-metric"]:checked')?.value ?? "change", false);
statePicker();
slopeChart();
smallMultiples();
peakTiming();
spreadChart();
selectState(selected);
