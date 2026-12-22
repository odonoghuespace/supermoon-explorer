"use strict";

(() => {
  const group = $("event-group"), kind = $("event-kind-filter"), fromYear = $("from-year"), toYear = $("to-year");
  const aligned = $("aligned-orbit"), history = $("event-history");
  const supers = ranked.filter(event => event.isSuper);
  const micros = farthest.filter(event => event.isMicro);
  const mixed = [...supers, ...micros];
  const pinKey = "supermoon-explorer-pins";
  const allStart = Date.UTC(2000, 0, 1), allEnd = Date.UTC(2101, 0, 1);
  const monthLabel = new Intl.DateTimeFormat("en-GB", {month: "short", timeZone: "UTC"});
  let pins = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(pinKey) ?? "[]");
    if (Array.isArray(saved)) pins = new Set(saved.filter(epoch => byEpoch.has(epoch)));
  } catch {
    // Comparisons still work when a browser disables local storage.
  }

  for (let year = 2000; year <= 2100; year++) {
    fromYear.add(new Option(String(year), String(year)));
    toYear.add(new Option(String(year), String(year)));
  }
  fromYear.value = "2000";
  toYear.value = "2100";

  let displayed = [], highlighted = null, view = "solar", hasMicros = false, hasOthers = false;
  const plots = new Map();
  const apsisOffset = event => wrap(-(event.isMicro ? event.apoAngle : event.periAngle));
  const lunarDirection = event => (event.isMicro ? 180 : 0) + apsisOffset(event);
  const solarLongitude = event => (Math.atan2(event.earthXY[1], event.earthXY[0]) / radians + 360) % 360;
  const seasons = [[0, "Sep"], [90, "Dec"], [180, "Mar"], [270, "Jun"]];

  function color(event, alpha = 1) {
    const t = (event.epoch * minute - allStart) / (allEnd - allStart);
    const start = [130, 182, 255], end = [255, 193, 129];
    return `rgba(${start.map((value, i) => Math.round(value + (end[i] - value) * t)).join(",")},${alpha})`;
  }

  function angleLabel(event) {
    const delta = apsisOffset(event);
    const magnitude = Math.abs(delta);
    const apsis = event.isMicro ? "apogee" : "perigee";
    return magnitude < .05 ? `at ${apsis}` : `${magnitude.toFixed(1)}° ${delta < 0 ? "before" : "after"} ${apsis}`;
  }

  function setDetail(event) {
    const available = displayed.includes(current);
    const position = event && (view === "solar"
      ? `Earth at ${solarLongitude(event).toFixed(1)}° · ${Math.hypot(...event.earthXY).toFixed(3)} AU from Sun`
      : angleLabel(event));
    const rank = event && (event.isMicro ? `Farthest #${event.farRank}` : `Closest #${event.rank}`);
    $("point-detail").textContent = event
      ? `${dateOnly.format(event.date)} · ${rank} · ${position}`
      : displayed.length ? "Select a point to open that event in the animation."
      : group.value === "pinned" ? "Pin an event from the animation to build a comparison." : "No matching events.";
    document.querySelector(".comparison-nav a").hidden = !available;
    $("previous-point").disabled = $("next-point").disabled = !displayed.length || (displayed.length === 1 && available);
  }

  function renderGroup() {
    const selectedYear = Number(yearPicker.value) || current.year;
    const firstYear = Number(fromYear.value), lastYear = Number(toYear.value);
    const pool = {super: supers, micro: micros, both: mixed}[kind.value];
    const leaders = count => kind.value === "both" ? [...supers.slice(0, count), ...micros.slice(0, count)] : pool.slice(0, count);
    const groups = {
      selected: () => [current],
      pinned: () => [...pins].map(epoch => byEpoch.get(epoch)),
      year: () => pool.filter(event => event.year === selectedYear),
      top10: () => leaders(10),
      top100: () => leaders(100),
      years: () => pool.filter(event => event.year >= firstYear && event.year <= lastYear),
      all: () => pool.slice(),
    };
    displayed = groups[group.value]().sort((a, b) => a.epoch - b.epoch);
    highlighted = null;
    hasMicros = displayed.some(event => event.isMicro);
    hasOthers = displayed.some(event => !event.isMicro);
    kind.disabled = group.value === "selected" || group.value === "pinned";
    $("year-range").hidden = group.value !== "years";
    $("clear-pins").hidden = group.value !== "pinned" || !pins.size;
    group.querySelector('option[value="pinned"]').textContent = `Pinned events (${pins.size})`;
    group.querySelector('option[value="year"]').textContent = `Selected year (${selectedYear})`;
    group.querySelector('option[value="top10"]').textContent = kind.value === "both" ? "Top 10 of each type" : "Top 10";
    group.querySelector('option[value="top100"]').textContent = kind.value === "both" ? "Top 100 of each type" : "Top 100";
    const isPinned = pins.has(current.epoch);
    $("pin-event").setAttribute("aria-pressed", String(isPinned));
    $("pin-event").textContent = isPinned ? "Pinned" : "Pin event";
    const distances = displayed.map(event => Math.abs(apsisOffset(event))).sort((a, b) => a - b);
    const mid = (distances.length - 1) / 2;
    const median = (distances[Math.floor(mid)] + distances[Math.ceil(mid)]) / 2;
    const count = `${displayed.length} ${displayed.length === 1 ? "event" : "events"}`;
    $("group-summary").textContent = view === "lunar" && displayed.length > 1
      ? `${count} · Median angular offset ${median.toFixed(1)}°` : count;
    const lunar = view === "lunar", combined = hasMicros && hasOthers;
    const apsis = hasMicros && !hasOthers ? "apogee" : "perigee";
    $("compare-solar").setAttribute("aria-pressed", String(!lunar));
    $("compare-lunar").setAttribute("aria-pressed", String(lunar));
    $("comparison-intro").textContent = lunar
      ? "Compare where the Moon was in its orbit at full phase."
      : "See where Earth was in its orbit around the Sun at each full Moon.";
    $("orbit-position-title").textContent = lunar ? "Moon’s position in its orbit" : "Earth’s position in its orbit";
    $("orbit-position-caption").textContent = lunar
      ? "Each point marks the Moon at full phase on a common schematic orbit."
      : "Each point marks Earth’s position at full phase. The Sun is enlarged.";
    $("history-caption").textContent = !lunar ? "Month labels mark the equinox and solstice directions."
      : combined ? "Perigee is at 0°, apogee at 180°. Each point shows its offset from the relevant apsis."
      : `Negative angles are before ${apsis}. Positive angles are after.`;
    aligned.setAttribute("aria-label", `${lunar ? "Moon positions around Earth" : "Earth positions around the Sun"} at full phase. Use the arrow keys to select an event.`);
    history.setAttribute("aria-label", `${lunar ? "Moon position relative to perigee or apogee" : "Earth’s position around the Sun"} plotted by date. Use the arrow keys to select an event.`);
    $("shape-key").hidden = !(combined && displayed.some(event => event.isSuper));
    setDetail(displayed.includes(current) ? current : null);
    drawPlots();
  }

  function canvasContext(canvas) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const pen = canvas.getContext("2d");
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, w, h);
    return {pen, w, h};
  }

  function paintPoints(pen, points, alpha) {
    for (const {event, x, y} of points) {
      const size = points.length > 100 ? 3 : 4;
      if (event.isMicro) {
        pen.beginPath();
        pen.moveTo(x, y - size - .5);
        pen.lineTo(x + size + .5, y);
        pen.lineTo(x, y + size + .5);
        pen.lineTo(x - size - .5, y);
        pen.closePath();
      } else circle(pen, x, y, size);
      pen.fillStyle = color(event, alpha);
      pen.fill();
    }
    const point = points.find(({event}) => event === (highlighted ?? current));
    if (!point) return;
    circle(pen, point.x, point.y, 7);
    pen.lineWidth = 1.5;
    pen.strokeStyle = "#fff1cf";
    pen.stroke();
    pen.lineWidth = 1;
  }

  function drawAligned() {
    const {pen, w, h} = canvasContext(aligned);
    const a = Math.min(w * .32, (h / 2 - 22) / .85);
    const e = .53, cx = w / 2 + a * e, cy = h / 2;
    const coords = theta => {
      const radius = a * (1 - e * e) / (1 + e * Math.cos(theta));
      return [cx + radius * Math.cos(theta), cy - radius * Math.sin(theta)];
    };
    const [periX] = coords(0), [apoX] = coords(Math.PI);
    segment(pen, [apoX, cy], [periX, cy], "#526782", [4, 5]);
    pen.beginPath();
    pen.ellipse(w / 2, cy, a, a * Math.sqrt(1 - e * e), 0, 0, tau);
    pen.strokeStyle = "#7599c6";
    pen.stroke();
    globe(pen, "earth", cx, cy, 9);
    for (const [x, label, hue] of [[apoX, "Apogee", "#b3c4df"], [periX, "Perigee", "#ffd6a3"]]) {
      circle(pen, x, cy, 2.6);
      pen.fillStyle = hue;
      pen.fill();
      pen.font = "600 13px system-ui";
      pen.textAlign = "center";
      pen.fillText(label, x, cy - 16);
    }
    const points = displayed.map(event => {
      const [x, y] = coords(lunarDirection(event) * radians);
      return {event, x, y};
    });
    paintPoints(pen, points, points.length > 100 ? .25 : .72);
    plots.set(aligned, points);
  }

  function drawSolar() {
    const {pen, w, h} = canvasContext(aligned);
    const center = [w / 2, h / 2], scale = Math.min(w / 2 - 44, h / 2 - 24);
    const point = (x, y) => [center[0] + x * scale, center[1] - y * scale];
    circle(pen, ...center, scale);
    pen.strokeStyle = "#7599c6";
    pen.stroke();
    for (const [degrees, name] of seasons) {
      const theta = degrees * radians;
      const x = Math.cos(theta), y = Math.sin(theta);
      segment(pen, point(0, 0), point(x * 1.02, y * 1.02), "#526782", [3, 5]);
      const [labelX, labelY] = [center[0] + x * (scale + 17), center[1] - y * (scale + 15)];
      pen.font = "600 13px system-ui";
      pen.textAlign = "center";
      pen.textBaseline = "middle";
      pen.fillStyle = "#b6c8e4";
      pen.fillText(name, labelX, labelY);
    }
    globe(pen, "sun", ...center, 13);
    pen.font = "600 12px system-ui";
    pen.fillStyle = "#ffd6a3";
    pen.fillText("Sun", center[0], center[1] + 24);
    const points = displayed.map(event => {
      const [x, y] = point(...event.earthXY);
      return {event, x, y};
    });
    paintPoints(pen, points, points.length > 140 ? .37 : .78);
    plots.set(aligned, points);
  }

  function chartRange() {
    if (group.value === "all") return [2000, 2100];
    if (group.value === "years") return [Number(fromYear.value), Number(toYear.value)];
    if (displayed.length) return [displayed[0].year, displayed.at(-1).year];
    return [current.year, current.year];
  }

  function drawHistory() {
    const {pen, w, h} = canvasContext(history);
    const left = 54, right = w - 16, top = 20, bottom = h - 29;
    const [firstYear, lastYear] = chartRange();
    const start = Date.UTC(firstYear, 0, 1), end = Date.UTC(lastYear + 1, 0, 1);
    const combined = hasMicros && hasOthers, solar = view === "solar";
    const maxAngle = Math.max(15, ...displayed.map(event => Math.abs(apsisOffset(event))));
    const step = maxAngle <= 60 ? 15 : 45;
    const limit = Math.ceil(maxAngle / step) * step;
    const signed = degree => degree === 0 ? (hasMicros ? "Apogee" : "Perigee")
      : `${degree > 0 ? "+" : "−"}${Math.abs(degree)}°`;
    const min = solar ? 0 : combined ? -90 : -limit;
    const max = solar ? 360 : combined ? 270 : limit;
    const ticks = solar ? [...seasons, [360, "Sep"]] : combined
      ? [[-90, "−90°"], [0, "Perigee"], [90, "90°"], [180, "Apogee"], [270, "270°"]]
      : Array.from({length: 2 * limit / step + 1}, (_, i) => [i * step - limit, signed(i * step - limit)]);
    const x = t => left + (right - left) * (t - start) / (end - start);
    const y = degrees => bottom - (bottom - top) * (degrees - min) / (max - min);
    pen.font = "12px system-ui";
    pen.textBaseline = "middle";
    pen.textAlign = "right";
    for (const [degree, label] of ticks) {
      const lineY = y(degree);
      const apsisLine = !solar && (degree === 0 || combined && degree === 180);
      segment(pen, [left, lineY], [right, lineY], apsisLine ? "#bd9b6d" : "#304057", apsisLine ? [] : [3, 4]);
      pen.fillStyle = apsisLine ? "#ffcb86" : "#aebed6";
      pen.fillText(label, left - 7, lineY);
    }
    pen.textAlign = "center";
    pen.fillStyle = "#aebed6";
    const tick = value => {
      const lineX = x(value);
      segment(pen, [lineX, top], [lineX, bottom], "#304057", [3, 4]);
      const label = firstYear === lastYear ? monthLabel.format(value) : String(new Date(value).getUTCFullYear());
      pen.fillText(label, lineX, bottom + 15);
    };
    if (firstYear === lastYear) {
      for (let month = 0; month < 12; month += 3) tick(Date.UTC(firstYear, month, 1));
    } else {
      const maxTicks = Math.max(3, Math.floor((right - left) / 66));
      const interval = [1, 2, 5, 10, 20, 25, 50].find(n => (lastYear + 1 - firstYear) / n <= maxTicks) ?? 50;
      for (let year = firstYear; year <= lastYear; year += interval) tick(Date.UTC(year, 0, 1));
    }
    const points = displayed.map(event => {
      const angle = solar ? solarLongitude(event) : combined ? (lunarDirection(event) + 450) % 360 - 90 : apsisOffset(event);
      return {event, x: x(event.epoch * minute), y: y(angle)};
    });
    paintPoints(pen, points, .82);
    plots.set(history, points);
  }

  function drawPlots() {
    if (view === "solar") drawSolar();
    else drawAligned();
    drawHistory();
  }

  function nearest(canvas, event) {
    const rect = canvas.getBoundingClientRect();
    let nearestEvent = null, best = 14;
    for (const point of plots.get(canvas) ?? []) {
      const distance = Math.hypot(event.clientX - rect.left - point.x, event.clientY - rect.top - point.y);
      if (distance < best) {
        best = distance;
        nearestEvent = point.event;
      }
    }
    return nearestEvent;
  }

  function move(delta) {
    if (!displayed.length) return;
    const index = displayed.indexOf(current);
    const next = index < 0 ? (delta > 0 ? 0 : displayed.length - 1)
      : (index + delta + displayed.length) % displayed.length;
    selectEvent(displayed[next]);
  }

  for (const canvas of [aligned, history]) {
    canvas.addEventListener("pointermove", event => {
      const hit = nearest(canvas, event);
      if (hit === highlighted) return;
      highlighted = hit;
      setDetail(hit ?? (displayed.includes(current) ? current : null));
      drawPlots();
    });
    canvas.addEventListener("pointerleave", () => {
      highlighted = null;
      setDetail(displayed.includes(current) ? current : null);
      drawPlots();
    });
    canvas.addEventListener("click", event => {
      const hit = nearest(canvas, event);
      if (hit) selectEvent(hit);
    });
    canvas.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      move(event.key === "ArrowLeft" ? -1 : 1);
    });
  }

  function savePins() {
    try { localStorage.setItem(pinKey, JSON.stringify([...pins])); } catch {}
    renderGroup();
  }

  $("pin-event").addEventListener("click", () => {
    if (pins.has(current.epoch)) pins.delete(current.epoch);
    else pins.add(current.epoch);
    savePins();
  });
  $("clear-pins").addEventListener("click", () => { pins.clear(); savePins(); });
  $("previous-point").addEventListener("click", () => move(-1));
  $("next-point").addEventListener("click", () => move(1));
  group.addEventListener("change", renderGroup);
  kind.addEventListener("change", renderGroup);
  for (const [id, mode] of [["compare-solar", "solar"], ["compare-lunar", "lunar"]]) {
    $(id).addEventListener("click", () => { view = mode; renderGroup(); });
  }
  fromYear.addEventListener("change", () => {
    if (Number(fromYear.value) > Number(toYear.value)) toYear.value = fromYear.value;
    renderGroup();
  });
  toYear.addEventListener("change", () => {
    if (Number(toYear.value) < Number(fromYear.value)) fromYear.value = toYear.value;
    renderGroup();
  });
  window.addEventListener("lunar-event-change", renderGroup);
  window.addEventListener("lunar-ranking-change", event => {
    if (event.detail !== "all") {
      kind.value = event.detail;
      renderGroup();
    }
  });
  yearPicker.addEventListener("change", renderGroup);
  const observer = new ResizeObserver(drawPlots);
  observer.observe(aligned);
  observer.observe(history);
  renderGroup();
})();
