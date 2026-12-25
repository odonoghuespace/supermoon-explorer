"use strict";

(() => {
  const group = $("event-group"), kind = $("event-kind-filter"), colourBy = $("colour-by");
  const fromYear = $("from-year"), toYear = $("to-year");
  const aligned = $("aligned-orbit"), history = $("event-history"), spread = $("sun-distance");
  const supers = ranked.filter(event => event.isSuper);
  const micros = farthest.filter(event => event.isMicro);
  const mixed = [...supers, ...micros];
  const pinKey = "supermoon-explorer-pins";
  const allStart = calendarMs(firstYear, 1), allEnd = calendarMs(lastYear + 1, 1);
  let pins = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(pinKey) ?? "[]");
    if (Array.isArray(saved)) pins = new Set(saved.filter(epoch => byEpoch.has(epoch)));
  } catch {
    // Comparisons still work when a browser disables local storage.
  }

  for (const input of [fromYear, toYear]) {
    input.min = firstYear;
    input.max = lastYear;
  }
  fromYear.value = String(Math.max(firstYear, 1900));
  toYear.value = String(Math.min(lastYear, 2100));
  const yearOf = input => Math.min(lastYear, Math.max(firstYear, Math.round(Number(input.value) || firstYear)));

  let displayed = [], highlighted = null, view = "solar", hasMicros = false, hasNonMicro = false;
  const plots = new Map();
  const apsisOffset = event => wrap(-(event.isMicro ? event.apoAngle : event.periAngle));
  const lunarDirection = event => (event.isMicro ? 180 : 0) + apsisOffset(event);
  const solarLongitude = event => (Math.atan2(event.earthXY[1], event.earthXY[0]) / radians + 360) % 360;
  const seasons = [[0, "Sep"], [90, "Dec"], [180, "Mar"], [270, "Jun"]];
  const apseTicks = [[0, "Perigee"], [90, "90°"], [180, "Apogee"], [270, "270°"], [360, "Perigee"]];
  const typeOf = event => event.isSuper ? "super" : event.isMicro ? "micro" : "other";
  const typeRGB = {super: [255, 180, 94], micro: [111, 182, 255], other: [154, 165, 182]};
  const drawOrder = {other: 0, micro: 1, super: 2};

  function color(event, alpha = 1) {
    if (colourBy.value === "type") return `rgba(${typeRGB[typeOf(event)].join(",")},${alpha})`;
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
      : view === "sun" ? `Sun ${sunSide(event)} · Moon ${km.format(event.distance)} km away`
      : angleLabel(event));
    const rank = event && (event.isMicro ? `Farthest #${event.farRank}` : `Closest #${event.rank}`);
    const type = event && {super: "Supermoon", micro: "Micromoon", other: "Full Moon"}[typeOf(event)];
    $("point-detail").textContent = event
      ? `${dateOnly.format(event.date)} · ${type} · ${rank} · ${position}`
      : displayed.length ? "Select a point to open that event in the animation."
      : group.value === "pinned" ? "Pin an event from the animation to build a comparison." : "No matching events.";
    document.querySelector(".comparison-nav a").hidden = !available;
    $("previous-point").disabled = $("next-point").disabled = !displayed.length || (displayed.length === 1 && available);
  }

  function renderGroup() {
    const selectedYear = Number(yearPicker.value) || current.year;
    const fromValue = yearOf(fromYear), toValue = yearOf(toYear);
    const pool = {super: supers, micro: micros, both: mixed, all: events}[kind.value];
    const paired = kind.value === "both" || kind.value === "all";
    const leaders = count => paired ? [...supers.slice(0, count), ...micros.slice(0, count)] : pool.slice(0, count);
    const groups = {
      selected: () => [current],
      pinned: () => [...pins].map(epoch => byEpoch.get(epoch)),
      year: () => pool.filter(event => event.year === selectedYear),
      top10: () => leaders(10),
      top100: () => leaders(100),
      years: () => pool.filter(event => event.year >= fromValue && event.year <= toValue),
      all: () => pool.slice(),
    };
    displayed = groups[group.value]().sort((a, b) => a.epoch - b.epoch);
    highlighted = null;
    hasMicros = displayed.some(event => event.isMicro);
    hasNonMicro = displayed.some(event => !event.isMicro);
    const counts = {super: 0, micro: 0, other: 0};
    for (const event of displayed) counts[typeOf(event)]++;
    const typesShown = Object.values(counts).filter(Boolean).length;
    kind.disabled = group.value === "selected" || group.value === "pinned";
    $("year-range").hidden = group.value !== "years";
    $("clear-pins").hidden = group.value !== "pinned" || !pins.size;
    group.querySelector('option[value="pinned"]').textContent = `Pinned events (${pins.size})`;
    group.querySelector('option[value="year"]').textContent = `Selected year (${selectedYear})`;
    group.querySelector('option[value="top10"]').textContent = paired ? "Top 10 of each type" : "Top 10";
    group.querySelector('option[value="top100"]').textContent = paired ? "Top 100 of each type" : "Top 100";
    const isPinned = pins.has(current.epoch);
    $("pin-event").setAttribute("aria-pressed", String(isPinned));
    $("pin-event").textContent = isPinned ? "Pinned" : "Pin event";
    const distances = displayed.map(event => Math.abs(apsisOffset(event))).sort((a, b) => a - b);
    const mid = (distances.length - 1) / 2;
    const median = (distances[Math.floor(mid)] + distances[Math.ceil(mid)]) / 2;
    let count = `${displayed.length} ${displayed.length === 1 ? "event" : "events"}`;
    if (typesShown > 1) {
      count += ` · ${[["super", "supermoon"], ["micro", "micromoon"], ["other", "other"]]
        .filter(([key]) => counts[key]).map(([key, name]) => `${counts[key]} ${name}${counts[key] === 1 || key === "other" ? "" : "s"}`).join(", ")}`;
    }
    $("group-summary").textContent = view === "lunar" && displayed.length > 1
      ? `${count} · Median angular offset ${median.toFixed(1)}°` : count;
    const lunar = view === "lunar", sun = view === "sun", combined = hasMicros && hasNonMicro;
    const apsis = hasMicros && !hasNonMicro ? "apogee" : "perigee";
    $("compare-solar").setAttribute("aria-pressed", String(view === "solar"));
    $("compare-lunar").setAttribute("aria-pressed", String(lunar));
    $("compare-sun").setAttribute("aria-pressed", String(sun));
    $("comparison-intro").textContent = sun
      ? "See where the Sun was, seen from Earth, compared with the Moon’s oval orbit at each full Moon."
      : lunar ? "Compare where the Moon was in its orbit at full phase."
      : "See where Earth was in its orbit around the Sun at each full Moon.";
    $("orbit-position-title").textContent = sun ? "Sun’s direction, with the Moon’s orbit held still"
      : lunar ? "Moon’s position in its orbit" : "Earth’s position in its orbit";
    $("orbit-position-caption").textContent = sun
      ? "Perigee is fixed to the right. Each point marks the Sun’s direction from Earth. Supermoons sit on the inner ring and micromoons on the outer ring. The larger Sun and Moon show the highlighted event."
      : lunar ? "Each point marks the Moon at full phase on a common schematic orbit."
      : "Each point marks Earth’s position at full phase. The Sun is enlarged.";
    $("history-title").textContent = sun ? "Sun’s direction over time" : "Position over time";
    $("history-caption").textContent = sun
      ? "The Sun’s angle from the perigee direction climbs through a full turn every 411.8 days, so each band of supermoons comes about 46 days later in the year than the last."
      : !lunar ? "Month labels mark the equinox and solstice directions."
      : combined ? "Perigee is at 0°, apogee at 180°. Each point shows its offset from the relevant apsis."
      : `Negative angles are before ${apsis}. Positive angles are after.`;
    aligned.setAttribute("aria-label", `${sun ? "Sun directions around Earth with the lunar perigee fixed"
      : lunar ? "Moon positions around Earth" : "Earth positions around the Sun"} at full phase. Use the arrow keys to select an event.`);
    history.setAttribute("aria-label", `${sun ? "The Sun’s angle from the lunar perigee direction"
      : lunar ? "Moon position relative to perigee or apogee" : "Earth’s position around the Sun"} plotted by date. Use the arrow keys to select an event.`);
    $("distance-figure").hidden = !sun;
    $("comparison").dataset.view = view;
    const byType = colourBy.value === "type";
    $("shape-key").hidden = !displayed.length || !(byType || typesShown > 1);
    $("other-key").hidden = !counts.other;
    $("gradient-key").hidden = byType;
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
    const ordered = points.slice().sort((a, b) => drawOrder[typeOf(a.event)] - drawOrder[typeOf(b.event)]);
    for (const {event, x, y} of ordered) {
      const size = points.length > 100 ? 3 : 4;
      const other = !event.isSuper && !event.isMicro;
      if (event.isMicro) {
        pen.beginPath();
        pen.moveTo(x, y - size - .5);
        pen.lineTo(x + size + .5, y);
        pen.lineTo(x, y + size + .5);
        pen.lineTo(x - size - .5, y);
        pen.closePath();
      } else circle(pen, x, y, other ? size - 1 : size);
      pen.fillStyle = color(event, other ? alpha * .8 : alpha);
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

  function label(pen, text, x, y, fill, align = "center", font = "600 13px system-ui") {
    pen.font = font;
    pen.textAlign = align;
    pen.textBaseline = "middle";
    pen.fillStyle = fill;
    pen.fillText(text, x, y);
  }

  function drawAligned() {
    const {pen, w, h} = canvasContext(aligned);
    if (!w || !h) return;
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
    for (const [x, text, hue] of [[apoX, "Apogee", "#b3c4df"], [periX, "Perigee", "#ffd6a3"]]) {
      circle(pen, x, cy, 2.6);
      pen.fillStyle = hue;
      pen.fill();
      label(pen, text, x, cy - 16, hue);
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
    if (!w || !h) return;
    const center = [w / 2, h / 2], scale = Math.min(w / 2 - 44, h / 2 - 24);
    const point = (x, y) => [center[0] + x * scale, center[1] - y * scale];
    circle(pen, ...center, scale);
    pen.strokeStyle = "#7599c6";
    pen.stroke();
    for (const [degrees, name] of seasons) {
      const theta = degrees * radians;
      const x = Math.cos(theta), y = Math.sin(theta);
      segment(pen, point(0, 0), point(x * 1.02, y * 1.02), "#526782", [3, 5]);
      label(pen, name, center[0] + x * (scale + 17), center[1] - y * (scale + 15), "#b6c8e4");
    }
    globe(pen, "sun", ...center, 13);
    label(pen, "Sun", center[0], center[1] + 24, "#ffd6a3", "center", "600 12px system-ui");
    const points = displayed.map(event => {
      const [x, y] = point(...event.earthXY);
      return {event, x, y};
    });
    paintPoints(pen, points, points.length > 140 ? .37 : .78);
    plots.set(aligned, points);
  }

  // The Sun's direction from Earth in a frame that holds the lunar perigee to the right.
  function drawSunFrame() {
    const {pen, w, h} = canvasContext(aligned);
    if (!w || !h) return;
    const cx = w / 2, cy = h / 2 - 6;
    const ring = Math.max(40, Math.min(w / 2 - 20, h / 2 - 26));
    const lanes = {super: ring * .8, other: ring * .9, micro: ring};
    const a = ring * .4, e = .45;
    const along = (theta, radius) => [cx + radius * Math.cos(theta), cy - radius * Math.sin(theta)];
    const onOval = theta => along(theta, a * (1 - e * e) / (1 + e * Math.cos(theta)));
    for (const radius of Object.values(lanes)) {
      circle(pen, cx, cy, radius);
      pen.strokeStyle = "#243247";
      pen.stroke();
    }
    segment(pen, [cx - ring, cy], [cx + ring, cy], "#526782", [4, 5]);
    pen.beginPath();
    pen.ellipse(cx - a * e, cy, a, a * Math.sqrt(1 - e * e), 0, 0, tau);
    pen.strokeStyle = "#7599c6";
    pen.stroke();
    const [periX] = onOval(0), [apoX] = onOval(Math.PI);
    for (const [x, text, hue] of [[apoX, "Apogee", "#b3c4df"], [periX, "Perigee", "#ffd6a3"]]) {
      circle(pen, x, cy, 2.6);
      pen.fillStyle = hue;
      pen.fill();
      label(pen, text, x + 5, cy - 10, hue, "left", "600 12px system-ui");
    }
    globe(pen, "earth", cx, cy, 7);
    label(pen, "◀ Sun here: full Moon at perigee", 6, h - 9, "#ffd6a3", "left", "600 11px system-ui");
    label(pen, "Sun here: full Moon at apogee ▶", w - 6, h - 9, "#b3c4df", "right", "600 11px system-ui");
    const focus = highlighted ?? (displayed.includes(current) ? current : null);
    if (focus) {
      const theta = sunAngle(focus) * radians;
      const sunAt = along(theta, ring * .66), moonAt = onOval(theta + Math.PI);
      segment(pen, moonAt, sunAt, "#ffca7d70", [5, 5]);
      globe(pen, "sun", ...sunAt, 8);
      globe(pen, "moon", ...moonAt, 4.5);
    }
    const points = displayed.map(event => {
      const [x, y] = along(sunAngle(event) * radians, lanes[typeOf(event)]);
      return {event, x, y};
    });
    paintPoints(pen, points, points.length > 140 ? .45 : .8);
    plots.set(aligned, points);
  }

  function chartRange() {
    if (group.value === "all") return [firstYear, lastYear];
    if (group.value === "years") return [yearOf(fromYear), yearOf(toYear)];
    if (displayed.length) return [displayed[0].year, displayed.at(-1).year];
    return [current.year, current.year];
  }

  function drawHistory() {
    const {pen, w, h} = canvasContext(history);
    if (!w || !h) return;
    const left = 58, right = w - 16, top = 20, bottom = h - 29;
    const [startYear, endYear] = chartRange();
    const start = calendarMs(startYear, 1), end = calendarMs(endYear + 1, 1);
    const combined = hasMicros && hasNonMicro, solar = view === "solar", sun = view === "sun";
    const maxAngle = Math.max(15, ...displayed.map(event => Math.abs(apsisOffset(event))));
    const step = maxAngle <= 60 ? 15 : 45;
    const limit = Math.ceil(maxAngle / step) * step;
    const signed = degree => degree === 0 ? (hasMicros ? "Apogee" : "Perigee")
      : `${degree > 0 ? "+" : "−"}${Math.abs(degree)}°`;
    const min = solar || sun ? 0 : combined ? -90 : -limit;
    const max = solar || sun ? 360 : combined ? 270 : limit;
    const ticks = solar ? [...seasons, [360, "Sep"]] : sun ? apseTicks : combined
      ? [[-90, "−90°"], [0, "Perigee"], [90, "90°"], [180, "Apogee"], [270, "270°"]]
      : Array.from({length: 2 * limit / step + 1}, (_, i) => [i * step - limit, signed(i * step - limit)]);
    const x = t => left + (right - left) * (t - start) / (end - start);
    const y = degrees => bottom - (bottom - top) * (degrees - min) / (max - min);
    pen.font = "12px system-ui";
    pen.textBaseline = "middle";
    pen.textAlign = "right";
    for (const [degree, text] of ticks) {
      const lineY = y(degree);
      const apsisLine = !solar && (degree % 180 === 0 && (sun || degree === 0 || combined));
      segment(pen, [left, lineY], [right, lineY], apsisLine ? "#bd9b6d" : "#304057", apsisLine ? [] : [3, 4]);
      pen.fillStyle = apsisLine ? "#ffcb86" : "#aebed6";
      pen.fillText(text, left - 7, lineY);
    }
    pen.textAlign = "center";
    pen.fillStyle = "#aebed6";
    const tick = value => {
      const lineX = x(value);
      segment(pen, [lineX, top], [lineX, bottom], "#304057", [3, 4]);
      const text = startYear === endYear ? monthNames[civil(value).month - 1] : yearLabel(civil(value).year);
      pen.fillText(text, lineX, bottom + 15);
    };
    if (startYear === endYear) {
      for (let month = 1; month <= 12; month += 3) tick(calendarMs(startYear, month));
    } else {
      const maxTicks = Math.max(3, Math.floor((right - left) / 66));
      const interval = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(n => (endYear + 1 - startYear) / n <= maxTicks) ?? 1000;
      for (let year = Math.ceil(startYear / interval) * interval; year <= endYear; year += interval) {
        if (year >= startYear) tick(calendarMs(year, 1));
      }
    }
    const points = displayed.map(event => {
      const angle = solar ? solarLongitude(event) : sun ? sunAngle(event)
        : combined ? (lunarDirection(event) + 450) % 360 - 90 : apsisOffset(event);
      return {event, x: x(event.epoch * minute), y: y(angle)};
    });
    paintPoints(pen, points, .82);
    plots.set(history, points);
  }

  // Full Moon distance against the Sun's angle from the lunar perigee direction.
  function drawSpread() {
    const {pen, w, h} = canvasContext(spread);
    if (!w || !h) return;
    const left = 66, right = w - 32, top = 14, bottom = h - 29;
    const low = 355000, high = 408000;
    const x = degrees => left + (right - left) * degrees / 360;
    const y = distance => bottom - (bottom - top) * (distance - low) / (high - low);
    pen.font = "12px system-ui";
    pen.textBaseline = "middle";
    pen.textAlign = "right";
    for (let distance = 360000; distance <= 400000; distance += 10000) {
      segment(pen, [left, y(distance)], [right, y(distance)], "#304057", [3, 4]);
      pen.fillStyle = "#aebed6";
      pen.fillText(`${km.format(distance / 1000)}k km`, left - 7, y(distance));
    }
    pen.textAlign = "center";
    for (const [degree, text] of apseTicks) {
      const apsisLine = degree % 180 === 0;
      segment(pen, [x(degree), top], [x(degree), bottom], apsisLine ? "#bd9b6d" : "#304057", apsisLine ? [] : [3, 4]);
      pen.fillStyle = apsisLine ? "#ffcb86" : "#aebed6";
      pen.fillText(text, x(degree), bottom + 15);
    }
    const points = displayed.map(event => ({event, x: x(sunAngle(event)), y: y(event.distance)}));
    paintPoints(pen, points, points.length > 140 ? .55 : .85);
    plots.set(spread, points);
  }

  function drawPlots() {
    if (view === "solar") drawSolar();
    else if (view === "sun") drawSunFrame();
    else drawAligned();
    drawHistory();
    if (view === "sun") drawSpread();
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

  for (const canvas of [aligned, history, spread]) {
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
    window.dispatchEvent(new Event("lunar-pins-change"));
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
  colourBy.addEventListener("change", renderGroup);
  for (const [id, mode] of [["compare-solar", "solar"], ["compare-lunar", "lunar"], ["compare-sun", "sun"]]) {
    $(id).addEventListener("click", () => { view = mode; renderGroup(); });
  }
  fromYear.addEventListener("change", () => {
    fromYear.value = yearOf(fromYear);
    if (yearOf(fromYear) > yearOf(toYear)) toYear.value = fromYear.value;
    renderGroup();
  });
  toYear.addEventListener("change", () => {
    toYear.value = yearOf(toYear);
    if (yearOf(toYear) < yearOf(fromYear)) fromYear.value = toYear.value;
    renderGroup();
  });
  window.addEventListener("lunar-event-change", renderGroup);
  window.addEventListener("lunar-ranking-change", event => {
    kind.value = event.detail;
    renderGroup();
  });
  yearPicker.addEventListener("change", renderGroup);
  const observer = new ResizeObserver(drawPlots);
  observer.observe(aligned);
  observer.observe(history);
  observer.observe(spread);
  renderGroup();
})();
