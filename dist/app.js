"use strict";

const $ = id => document.getElementById(id);
const day = 86400000, minute = 60000, tau = 2 * Math.PI, radians = Math.PI / 180;
const km = new Intl.NumberFormat("en-GB", {maximumFractionDigits: 0});
const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Calendar date of a UT instant (ms after 1970): Julian before 15 October 1582, Gregorian after.
function civil(ms) {
  const z = Math.floor(ms / day) + 2440588;
  const alpha = Math.floor((z - 1867216.25) / 36524.25);
  const a = z >= 2299161 ? z + 1 + alpha - Math.floor(alpha / 4) : z;
  const b = a + 1524, c = Math.floor((b - 122.1) / 365.25), d = Math.floor(365.25 * c), e = Math.floor((b - d) / 30.6001);
  const month = e < 14 ? e - 1 : e - 13;
  const minutes = Math.floor((ms - Math.floor(ms / day) * day) / minute);
  return {year: month > 2 ? c - 4716 : c - 4715, month, day: b - d - Math.floor(30.6001 * e),
    hour: Math.floor(minutes / 60), minute: minutes % 60};
}
// ms after 1970 of 00:00 UT on a calendar date, using the same Julian/Gregorian switch.
function calendarMs(year, month, date = 1) {
  const gregorian = year > 1582 || year === 1582 && (month > 10 || month === 10 && date >= 15);
  const y = month > 2 ? year : year - 1, m = month > 2 ? month : month + 12;
  const century = Math.floor(y / 100);
  const jd = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + date
    + (gregorian ? 2 - century + Math.floor(century / 4) : 0) - 1524.5;
  return Math.round((jd - 2440587.5) * day);
}
const yearLabel = year => year >= 1000 ? String(year) : year > 0 ? `AD ${year}` : `${1 - year} BC`;
const twoDigits = value => String(value).padStart(2, "0");
const dateOnly = {format: value => { const c = civil(+value); return `${c.day} ${monthNames[c.month - 1]} ${yearLabel(c.year)}`; }};
const clockTime = {format: value => { const c = civil(+value); return `${twoDigits(c.hour)}:${twoDigits(c.minute)}`; }};
const radii = {earth: 6371, moon: 1737.4, sun: 695700};
const angleDiameter = distance => 2 * Math.asin(radii.moon / distance) / radians * 60;
const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
const sameInstant = (a, b) => Math.abs(a - b) <= 0.5 / 1440;

const trackStride = 7;
const catalogue = window.SUPERMOON_DATA;
const firstYear = catalogue.first, lastYear = catalogue.last;
const rangeText = `${firstYear === 1 ? "AD 1" : firstYear}–${lastYear}`;
const events = catalogue.events.map(([epoch, distance, periOffset, perigee, apoOffset, apogee,
  periAngle, apoAngle, apsides, earthXY, chunk]) => {
  const date = new Date(epoch * minute);
  const span = apogee - perigee;
  return {
    epoch, date, year: civil(epoch * minute).year, distance, perigee, apogee, chunk, track: null,
    periDay: periOffset / 1440, apoDay: apoOffset / 1440, periAngle, apoAngle, apsides, earthXY,
    isSuper: distance <= perigee + 0.1 * span,
    isMicro: distance >= apogee - 0.1 * span,
  };
});
// The Sun's direction from Earth at full phase, measured anticlockwise from the lunar perigee direction.
// The apse line is the mean of the bracketing perigee and the direction opposite the bracketing apogee.
const apseAxis = event => event.periAngle + wrap(event.apoAngle - 180 - event.periAngle) / 2;
const sunAngle = event => ((180 - apseAxis(event)) % 360 + 360) % 360;
function sunSide(event) {
  const fromApogee = Math.abs(wrap(sunAngle(event) - 180));
  return fromApogee <= 90 ? `${Math.round(fromApogee)}° from apogee end` : `${Math.round(180 - fromApogee)}° from perigee end`;
}
const ranked = events.slice().sort((a, b) => a.distance - b.distance || a.epoch - b.epoch);
const farthest = events.slice().sort((a, b) => b.distance - a.distance || a.epoch - b.epoch);
ranked.forEach((event, index) => { event.rank = index + 1; });
farthest.forEach((event, index) => { event.farRank = index + 1; });
const byEpoch = new Map(events.map(event => [event.epoch, event]));
const yearPicker = $("year"), list = $("ranking-list"), slider = $("timeline");
yearPicker.min = firstYear;
yearPicker.max = lastYear;
const byChunk = new Map();
for (const event of events) {
  if (!byChunk.has(event.chunk)) byChunk.set(event.chunk, []);
  byChunk.get(event.chunk).push(event);
}
const trackRequests = new Map();
// Daily positions live in one file per century, fetched the first time an event in it is opened.
function loadTracks(chunk) {
  if (!trackRequests.has(chunk)) {
    trackRequests.set(chunk, new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `data/tracks/c${twoDigits(chunk)}.js?v=5`;
      script.onload = () => {
        const table = (window.SUPERMOON_TRACKS || {})[chunk] || {};
        for (const event of byChunk.get(chunk) || []) event.track = table[event.epoch] || null;
        delete window.SUPERMOON_TRACKS[chunk];
        resolve();
      };
      script.onerror = () => {
        trackRequests.delete(chunk);
        reject(new Error(`Could not load ${script.src}`));
      };
      document.head.append(script);
    }));
  }
  return trackRequests.get(chunk);
}

let current = ranked[0], time = 0, playing = false, lastFrame = 0, frameId = 0;
const pageSize = 100;
let rankingKind = "super", filtered = [], shown = pageSize;
let trueScale = false, zoomStep = 0, panX = 0, panY = 0, drag = null;
const orbit = $("orbit"), phase = $("phase");
const ctx = orbit.getContext("2d"), face = phase.getContext("2d");
const images = {};
for (const name of ["earth", "moon", "sun"]) {
  images[name] = new Image();
  images[name].addEventListener("load", draw);
  images[name].src = `assets/${name}.webp`;
}

function offsetLabel(event) {
  const offset = event.isMicro ? event.apoDay : event.periDay;
  const minutes = Math.round(Math.abs(offset) * 1440);
  if (!minutes) return event.isMicro ? "At apogee" : "At perigee";
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes / 60) % 24, mins = minutes % 60;
  const duration = [days && `${days}d`, hours && `${hours}h`, (mins || !days && !hours) && `${mins}m`].filter(Boolean).join(" ");
  return `${duration} ${offset > 0 ? "before" : "after"}`;
}

function selectEvent(event) {
  setPlaying(false);
  current = event;
  $("event-kind").textContent = event.isSuper ? "Supermoon" : event.isMicro ? "Micromoon" : "Full Moon";
  $("event-kind").classList.toggle("micro-color", event.isMicro);
  $("event-title").textContent = dateOnly.format(event.date);
  $("rank-badge").textContent = event.isMicro ? `Farthest #${event.farRank}` : `Closest #${event.rank}`;
  $("rank-badge").classList.toggle("micro-badge", event.isMicro);
  $("rank-badge").title = `Rank among all full moons from ${rangeText.replace("–", " through ")}`;
  $("full-distance").textContent = `${km.format(event.distance)} km`;
  $("apsis-label").textContent = event.isMicro ? "Time from apogee" : "Time from perigee";
  $("apsis-offset").textContent = offsetLabel(event);
  $("diameter").textContent = `${angleDiameter(event.distance).toFixed(2)} arcmin`;
  $("sun-apse").textContent = sunSide(event);
  $("perigee-marker").style.left = `${(event.periDay + 15) * 100 / 30}%`;
  const apogeeInWindow = Math.abs(event.apoDay) <= 15;
  $("apogee-marker").hidden = $("jump-apogee").hidden = !apogeeInWindow;
  $("apogee-marker").style.left = `${(event.apoDay + 15) * 100 / 30}%`;
  for (const button of list.querySelectorAll("button[data-epoch]")) {
    if (Number(button.dataset.epoch) === event.epoch) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  setReady(Boolean(event.track));
  setTime(0);
  window.dispatchEvent(new Event("lunar-event-change"));
  if (!event.track) {
    loadTracks(event.chunk).then(() => {
      if (current !== event) return;
      setReady(Boolean(event.track));
      setTime(time);
    }, () => {
      if (current === event) $("sim-time").textContent = "Orbit data could not be loaded. Reload to try again.";
    });
  }
}

// Until an event's daily positions arrive, only the full Moon itself can be shown.
function setReady(ready) {
  for (const id of ["play", "timeline", "jump-perigee", "jump-apogee", "jump-full"]) $(id).disabled = !ready;
  orbit.classList.toggle("waiting", !ready);
}

function makeRow(event) {
  const row = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.epoch = event.epoch;
  if (current.epoch === event.epoch) button.setAttribute("aria-current", "true");
  for (const [className, content] of [
    ["row-rank", `#${rankingKind === "micro" ? event.farRank : event.rank}`],
    ["row-date", dateOnly.format(event.date)],
    ["row-distance", `${km.format(event.distance)} km`],
  ]) {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = content;
    button.append(span);
  }
  row.append(button);
  return row;
}

function renderRanking(appendFrom = 0) {
  if (appendFrom === 0) list.replaceChildren();
  list.append(...filtered.slice(appendFrom, shown).map(makeRow));
  const showing = Math.min(shown, filtered.length);
  const label = {super: "supermoons", micro: "micromoons", all: "full moons"}[rankingKind];
  if (!filtered.length) {
    const empty = document.createElement("li");
    empty.className = "empty-ranking";
    empty.textContent = `No ${label} meet the cutoff in ${yearPicker.value}.`;
    list.append(empty);
  }
  $("ranking-count").textContent = `${showing} of ${filtered.length} ${label}`;
  $("more").hidden = showing >= filtered.length;
}

function applyFilters(chooseFirst) {
  const year = Number(yearPicker.value);
  const inYear = event => !year || event.year === year;
  filtered = (rankingKind === "micro" ? farthest : ranked).filter(event => inYear(event)
    && (rankingKind === "all" || (rankingKind === "micro" ? event.isMicro : event.isSuper)));
  $("ranking-title").textContent = rankingKind === "micro" ? "Farthest full moons" : "Closest full moons";
  $("ranking-subtitle").textContent = rankingKind === "micro" ? "Farthest first by Earth–Moon distance" : "Closest first by Earth–Moon distance";
  for (const [mode, button] of [["super", "super-only"], ["micro", "micro-only"], ["all", "show-all"]]) {
    $(button).setAttribute("aria-pressed", String(rankingKind === mode));
  }
  const currentIndex = filtered.indexOf(current);
  shown = chooseFirst || currentIndex < pageSize ? pageSize : currentIndex + 1;
  if (filtered.length && (chooseFirst || currentIndex < 0)) selectEvent(filtered[0]);
  renderRanking();
  list.scrollTop = 0;
  if (!chooseFirst && currentIndex >= pageSize) list.querySelector("[aria-current=true]")?.scrollIntoView({block: "nearest"});
}

function interpolate(track, offset, field, angular) {
  const index = Math.min(29, Math.floor(offset + 15));
  const fraction = offset + 15 - index;
  const a = track[index * trackStride + field], b = track[(index + 1) * trackStride + field];
  if (angular) return (a / 100 + fraction * wrap((b - a) / 100)) * radians;
  const before = track[Math.max(0, index - 1) * trackStride + field];
  const after = track[Math.min(30, index + 2) * trackStride + field];
  const slopeA = index === 0 ? b - a : (b - before) / 2;
  const slopeB = index === 29 ? b - a : (after - a) / 2;
  return a + fraction * (slopeA + fraction * (3 * (b - a) - 2 * slopeA - slopeB + fraction * (2 * (a - b) + slopeA + slopeB)));
}

function motion() {
  if (!current.track) {
    return {direction: 0, sun: Math.PI, elongation: Math.PI, distance: current.distance, illumination: 1};
  }
  const atFull = sameInstant(time, 0), atPerigee = sameInstant(time, current.periDay), atApogee = sameInstant(time, current.apoDay);
  const direction = atFull ? 0 : atPerigee ? current.periAngle * radians : atApogee
    ? current.apoAngle * radians : interpolate(current.track, time, 0, true);
  const sun = Math.PI + interpolate(current.track, time, 2, true);
  const elongation = atFull ? Math.PI : ((direction - sun) % tau + tau) % tau;
  const distance = atFull ? current.distance : atPerigee ? current.perigee : atApogee ? current.apogee
    : interpolate(current.track, time, 1, false);
  return {direction, sun, elongation, distance, illumination: (1 - Math.cos(elongation)) / 2};
}

function circle(painter, x, y, radius) {
  painter.beginPath();
  painter.arc(x, y, radius, 0, tau);
}

function segment(painter, from, to, color, dash = []) {
  painter.save();
  painter.strokeStyle = color;
  painter.setLineDash(dash);
  painter.beginPath();
  painter.moveTo(...from);
  painter.lineTo(...to);
  painter.stroke();
  painter.restore();
}

function globe(painter, name, x, y, radius, lighting = null) {
  const palette = {earth: "#3b83c5", moon: "#b0ada9", sun: "#ffc477"};
  const image = images[name];
  painter.save();
  circle(painter, x, y, radius);
  painter.clip();
  painter.fillStyle = palette[name];
  painter.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  if (image?.complete && image.naturalWidth) painter.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
  if (lighting !== null) {
    const dx = Math.cos(lighting) * radius, dy = -Math.sin(lighting) * radius;
    const shade = painter.createLinearGradient(x + dx, y + dy, x - dx, y - dy);
    shade.addColorStop(0.44, "#070b1300");
    shade.addColorStop(0.65, "#070b13af");
    shade.addColorStop(1, "#070b13ed");
    painter.fillStyle = shade;
    painter.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  painter.restore();
}

let seed = 1986;
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const stars = Array.from({length: 200}, () => [random(), random(), random()]);

function diagramLabel(text, x, y, color) {
  const width = orbit.clientWidth, height = orbit.clientHeight;
  ctx.save();
  ctx.font = `600 ${width < 460 ? 12 : 14}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3.75;
  ctx.strokeStyle = "#101724";
  ctx.fillStyle = color;
  const edge = ctx.measureText(text).width / 2 + 5;
  x = Math.max(edge, Math.min(width - edge, x));
  y = Math.max(11, Math.min(height - 11, y));
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
  ctx.restore();
}

// Optional overlay: a measuring line between the Earth and Moon (centre to centre) with the distance in km.
let showDistance = false;
try { showDistance = localStorage.getItem("supermoon-show-distance") === "1"; } catch {}

function drawDistance(earth, moon, distance, earthRadius, moonRadius, gap = 12) {
  const dx = moon[0] - earth[0], dy = moon[1] - earth[1], length = Math.hypot(dx, dy);
  const text = `${km.format(distance)} km`;
  if (length < earthRadius + moonRadius + 30) {
    // Too close on screen for a line (e.g. Sun-to-Moon frame): label beside Earth instead.
    diagramLabel(`Earth–Moon ${text}`, earth[0], earth[1] - Math.max(earthRadius, 4) - 30, "#9fd8c4");
    return;
  }
  const ux = dx / length, uy = dy / length;
  let nx = uy, ny = -ux;
  if (ny > 0) [nx, ny] = [-nx, -ny];
  const offset = Math.max(earthRadius, moonRadius) + gap;
  const start = [earth[0] + ux * (earthRadius + 3) + nx * offset, earth[1] + uy * (earthRadius + 3) + ny * offset];
  const end = [moon[0] - ux * (moonRadius + 3) + nx * offset, moon[1] - uy * (moonRadius + 3) + ny * offset];
  segment(ctx, start, end, "#9fd8c4");
  for (const [x, y] of [start, end]) segment(ctx, [x - nx * 5, y - ny * 5], [x + nx * 5, y + ny * 5], "#9fd8c4");
  diagramLabel(text, (start[0] + end[0]) / 2 + nx * 13, (start[1] + end[1]) / 2 + ny * 13, "#bfeedd");
}

function drawScaledOrbit(position, width, height) {
  if (!current.track) {
    diagramLabel("Loading orbit data…", width / 2, height / 2, "#c9d9ef");
    return;
  }
  const solar = $("extent").value === "solar";
  const sunRange = interpolate(current.track, time, 6, false);
  const sunAngle = Math.PI + interpolate(current.track, time, 5, true);
  const px = 2 ** zoomStep * (solar ? Math.min(width * .76, height * 1.25) / 153000000
    : Math.min(width * .75, height * .75) / 830000);
  const earth = [width * (solar ? .87 : .5) + panX, height * .49 + panY];
  const project = (longitude, distance, latitude = 0) => {
    const radius = distance * Math.cos(latitude) * px;
    return [earth[0] + Math.cos(longitude) * radius, earth[1] - Math.sin(longitude) * radius];
  };
  const sun = project(sunAngle, sunRange);
  const [periLongitude, periLatitude, apoLongitude, apoLatitude] = current.apsides.map(angle => angle * radians);
  const moonDirection = sameInstant(time, current.periDay) ? periLongitude
    : sameInstant(time, current.apoDay) ? apoLongitude : interpolate(current.track, time, 3, true);
  const moonLatitude = sameInstant(time, current.periDay) ? periLatitude
    : sameInstant(time, current.apoDay) ? apoLatitude : interpolate(current.track, time, 4, false) * radians / 100;
  const moon = project(moonDirection, position.distance, moonLatitude);
  const visible = ([x, y], margin = 0) => x >= margin && x <= width - margin && y >= margin && y <= height - margin;

  if (!solar) {
    ctx.beginPath();
    for (let offset = -15; offset <= 15; offset += .25) {
      const point = project(interpolate(current.track, offset, 3, true), interpolate(current.track, offset, 1, false),
        interpolate(current.track, offset, 4, false) * radians / 100);
      if (offset === -15) ctx.moveTo(...point);
      else ctx.lineTo(...point);
    }
    ctx.strokeStyle = "#83a6d3";
    ctx.stroke();
    for (const [name, point, color] of [
      ["Perigee", project(periLongitude, current.perigee, periLatitude), "#ffcb86"],
      ["Apogee", project(apoLongitude, current.apogee, apoLatitude), "#b6c8e4"],
    ]) {
      if (!visible(point, 5)) continue;
      circle(ctx, ...point, 3);
      ctx.fillStyle = color;
      ctx.fill();
      diagramLabel(name, point[0], point[1] - 14, color);
    }
  }

  segment(ctx, earth, sun, "#ffca7d75", [7, 6]);
  if (!visible(sun, 12) && visible(earth, 25)) {
    const dx = Math.cos(sunAngle), dy = -Math.sin(sunAngle);
    const reach = Math.min(dx >= 0 ? (width - 25 - earth[0]) / dx : (25 - earth[0]) / dx,
      dy >= 0 ? (height - 25 - earth[1]) / dy : (25 - earth[1]) / dy);
    const tip = [earth[0] + reach * dx, earth[1] + reach * dy];
    segment(ctx, tip, [tip[0] - 8 * dx + 4 * dy, tip[1] - 8 * dy - 4 * dx], "#ffcb86");
    segment(ctx, tip, [tip[0] - 8 * dx - 4 * dy, tip[1] - 8 * dy + 4 * dx], "#ffcb86");
    diagramLabel("Sun direction", tip[0], tip[1] - 16, "#ffcb86");
  }

  const merged = Math.hypot(earth[0] - moon[0], earth[1] - moon[1]) < 14;
  for (const [name, point, color] of [["sun", sun, "#ffd095"], ["earth", earth, "#c9d9ef"], ["moon", moon, "#eef0f2"]]) {
    const radius = radii[name] * px;
    if (!visible(point, -radius)) continue;
    globe(ctx, name, ...point, radius, name === "sun" ? null : sunAngle);
    if (name === "moon" && merged) continue;
    if (radius < 1.3) {
      const [x, y] = point;
      segment(ctx, [x - 5, y], [x + 5, y], color);
      segment(ctx, [x, y - 5], [x, y + 5], color);
    }
    const caption = name === "sun" ? "Sun" : name === "earth" ? (merged ? "Earth and Moon" : "Earth")
      : sameInstant(time, 0) ? "Full Moon" : "Moon";
    diagramLabel(caption, point[0], point[1] + Math.max(radius, 4) + 13, color);
  }
  if (showDistance && visible(earth, -20)) drawDistance(earth, moon, position.distance, radii.earth * px, radii.moon * px, 28);

  const maxScale = Math.min(width * .24, 135) / px;
  const power = 10 ** Math.floor(Math.log10(maxScale));
  const units = (maxScale >= 5 * power ? 5 : maxScale >= 2 * power ? 2 : 1) * power;
  const first = [20, height - 13], last = [20 + units * px, height - 13];
  segment(ctx, first, last, "#c9d9ef");
  for (const [x, y] of [first, last]) segment(ctx, [x, y - 3], [x, y + 3], "#c9d9ef");
  diagramLabel(`${km.format(units)} km`, (first[0] + last[0]) / 2, first[1] - 10, "#c9d9ef");
  const caption = solar && visible(sun) ? "True scale · Crosshair marks Earth and Moon when their disks are smaller than a pixel."
    : "True scale · The Sun is outside this frame. Drag to pan, or fit Sun to Moon.";
  if ($("true-caption").textContent !== caption) $("true-caption").textContent = caption;
}

function drawOrbit(position) {
  const width = orbit.clientWidth, height = orbit.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (orbit.width !== Math.round(width * dpr) || orbit.height !== Math.round(height * dpr)) {
    orbit.width = Math.round(width * dpr);
    orbit.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  for (const [x, y, brightness] of stars) {
    ctx.fillStyle = `rgba(196, 214, 251, ${0.12 + 0.48 * brightness})`;
    ctx.fillRect(x * width, y * height, brightness > 0.93 ? 2 : 1, 1);
  }
  if (trueScale) {
    drawScaledOrbit(position, width, height);
    return;
  }

  const earth = [width * .57, height * .51];
  // Real eccentricity is about 0.055; 0.3 keeps the oval visible without overdoing it.
  const e = .3, a = Math.min(width * .37, height * .5 - 25) / (1 + e);
  const axis = current.periAngle * radians;
  const coords = (direction, radius) => [earth[0] + Math.cos(direction) * radius, earth[1] - Math.sin(direction) * radius];
  const onOrbit = direction => coords(direction, a * (1 - e * e) / (1 + e * Math.cos(direction - axis)));
  const sun = coords(position.sun, width * .46);
  const sunlightReach = onOrbit(position.sun + Math.PI);
  const perigee = onOrbit(axis), apogee = onOrbit(axis + Math.PI);
  const moon = onOrbit(position.direction), full = onOrbit(0);
  const sunRadius = Math.min(34, width * .071), earthRadius = Math.min(26, width * .048);
  const moonRadius = Math.min(15, width * .031) * 384400 / position.distance;

  const glow = ctx.createRadialGradient(sun[0], sun[1], sunRadius * .48, sun[0], sun[1], sunRadius * 3.6);
  glow.addColorStop(0, "#ffc78990");
  glow.addColorStop(.4, "#ffb87417");
  glow.addColorStop(1, "#ffb87400");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  for (const offset of [-9, 0, 9]) {
    segment(ctx, [sun[0], sun[1] + offset], [sunlightReach[0], sunlightReach[1] + offset],
      offset === 0 ? "#ffca7d75" : "#ffca7d28", offset === 0 ? [7, 6] : []);
  }
  segment(ctx, perigee, apogee, "#879fbb62", [3, 6]);
  segment(ctx, earth, moon, "#a9c7fa43", [4, 5]);

  const trace = (start, end) => {
    ctx.beginPath();
    ctx.moveTo(...onOrbit(start));
    for (let index = 1; index <= 120; index++) ctx.lineTo(...onOrbit(start + (end - start) * index / 120));
    ctx.stroke();
  };
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = "#83a6d3";
  trace(0, tau);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffc582bc";
  trace(axis - .37, axis + .37);
  if (current.isMicro) {
    ctx.strokeStyle = "#a7d5ff";
    trace(axis + Math.PI - .37, axis + Math.PI + .37);
  }
  ctx.lineWidth = 1;

  ctx.fillStyle = "#ffcb86";
  circle(ctx, ...perigee, 3.8);
  ctx.fill();
  ctx.fillStyle = "#a9bdde";
  circle(ctx, ...apogee, 3.2);
  ctx.fill();
  if (!sameInstant(time, 0) && Math.hypot(moon[0] - full[0], moon[1] - full[1]) > moonRadius + 4) {
    ctx.strokeStyle = "#e0e7f9a0";
    ctx.setLineDash([3, 3]);
    circle(ctx, ...full, moonRadius + 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  globe(ctx, "sun", ...sun, sunRadius);
  globe(ctx, "earth", ...earth, earthRadius, position.sun);
  circle(ctx, ...earth, earthRadius + .65);
  ctx.strokeStyle = "#71a6d986";
  ctx.stroke();
  globe(ctx, "moon", ...moon, moonRadius, position.sun);
  circle(ctx, ...moon, moonRadius + .65);
  ctx.strokeStyle = "#f3e9d1a0";
  ctx.stroke();

  diagramLabel("Sun", sun[0], sun[1] + sunRadius + 17, "#ffd095");
  const nearbyMoon = Math.abs(moon[0] - earth[0]) < 64 && Math.abs(moon[1] - earth[1]) < 30;
  const earthLabelY = nearbyMoon ? Math.max(earth[1] + earthRadius + 15, moon[1] + moonRadius + 29) : earth[1] + earthRadius + 15;
  diagramLabel("Earth", earth[0], earthLabelY, "#c9d9ef");
  // Apsis labels sit just outside the orbit, pushed further out when the Moon is on top of them.
  const apsisLabel = (text, point, direction, color) => {
    const near = Math.hypot(moon[0] - point[0], moon[1] - point[1]) < moonRadius + 26;
    const reach = 13 + Math.abs(Math.cos(direction)) * 26 + (near ? moonRadius * 2 + 4 : 0);
    let x = point[0] + Math.cos(direction) * reach, y = point[1] - Math.sin(direction) * reach;
    // If that lands on the Sun, put the label above the point instead.
    if (Math.abs(x - sun[0]) < sunRadius + 34 && Math.abs(y - sun[1]) < sunRadius + 10) [x, y] = [point[0], point[1] - 17];
    diagramLabel(text, x, y, color);
  };
  apsisLabel("Perigee", perigee, axis, "#ffcb86");
  apsisLabel("Apogee", apogee, axis + Math.PI, "#b6c8e4");
  diagramLabel(sameInstant(time, 0) ? "Full Moon" : "Moon", moon[0], moon[1] + moonRadius + 13, "#eef0f2");
  if (showDistance) drawDistance(earth, moon, position.distance, earthRadius, moonRadius);
}

function drawPhase(position) {
  const x = phase.width / 2, y = phase.height / 2;
  const radius = 52 * 384400 / position.distance;
  const waxing = position.elongation <= Math.PI, side = waxing ? 1 : -1;
  face.clearRect(0, 0, phase.width, phase.height);
  globe(face, "moon", x, y, radius);
  circle(face, x, y, radius);
  face.fillStyle = "#0c111bde";
  face.fill();
  face.save();
  face.beginPath();
  face.ellipse(x, y, radius, radius, 0, -Math.PI / 2, Math.PI / 2, !waxing);
  for (let index = 1; index <= 60; index++) {
    const theta = Math.PI / 2 - index * Math.PI / 60;
    face.lineTo(x + side * (1 - 2 * position.illumination) * radius * Math.cos(theta), y + radius * Math.sin(theta));
  }
  face.closePath();
  face.clip();
  globe(face, "moon", x, y, radius);
  face.restore();
  circle(face, x, y, radius + .8);
  face.strokeStyle = "#abb9d255";
  face.stroke();
}

function draw() {
  const positions = motion();
  drawOrbit(positions);
  drawPhase(positions);
}

function setTime(offset) {
  time = Math.min(15, Math.max(-15, offset));
  slider.value = time;
  const moment = new Date(current.epoch * minute + time * day);
  const label = `${dateOnly.format(moment)} · ${clockTime.format(moment)} UT${current.track ? "" : " · loading orbit…"}`;
  $("sim-time").textContent = label;
  slider.setAttribute("aria-valuetext", label);
  $("jump-full").classList.toggle("active", sameInstant(time, 0));
  $("jump-perigee").classList.toggle("active", sameInstant(time, current.periDay));
  $("jump-apogee").classList.toggle("active", sameInstant(time, current.apoDay));
  const positions = motion();
  const degrees = positions.elongation / radians;
  const phaseName = degrees < 1 || degrees > 359 ? "New Moon"
    : Math.abs(degrees - 180) < 1 ? "Full Moon"
    : Math.abs(degrees - 90) < 1 ? "First quarter"
    : Math.abs(degrees - 270) < 1 ? "Last quarter"
    : degrees < 90 ? "Waxing crescent"
    : degrees < 180 ? "Waxing gibbous"
    : degrees < 270 ? "Waning gibbous" : "Waning crescent";
  $("phase-name").textContent = `${phaseName} · ${Math.round(100 * positions.illumination)}% lit`;
  $("live-distance").textContent = `${km.format(positions.distance)} km`;
  drawOrbit(positions);
  drawPhase(positions);
}

function frame(now) {
  if (!playing || !current.track) return;
  if (lastFrame) setTime(time + Math.min(.1, (now - lastFrame) / 1000) * 2);
  lastFrame = now;
  if (time >= 15) setPlaying(false);
  else frameId = requestAnimationFrame(frame);
}

function setPlaying(active) {
  if (playing === active) return;
  playing = active;
  $("play").textContent = active ? "Pause orbit" : "Play orbit";
  if (active) {
    if (sameInstant(time, 0) || time >= 15) setTime(-15);
    lastFrame = 0;
    frameId = requestAnimationFrame(frame);
  } else cancelAnimationFrame(frameId);
}

function jump(offset) {
  setPlaying(false);
  setTime(offset);
}

function updateZoom() {
  $("zoom-level").textContent = `${2 ** zoomStep}×`;
  $("zoom-out").disabled = zoomStep === 0;
  $("zoom-in").disabled = zoomStep === 3;
  $("reset-view").disabled = zoomStep === 0 && panX === 0 && panY === 0;
}

function resetView() {
  zoomStep = panX = panY = 0;
  updateZoom();
  draw();
}

function setScale(enabled) {
  trueScale = enabled;
  $("diagram-view").setAttribute("aria-pressed", String(!enabled));
  $("true-view").setAttribute("aria-pressed", String(enabled));
  $("true-controls").hidden = $("true-caption").hidden = !enabled;
  $("diagram-caption").hidden = enabled;
  orbit.classList.toggle("pannable", enabled);
  orbit.setAttribute("aria-label", enabled
    ? "True-scale projection of the Sun, Earth and Moon onto the ecliptic."
    : "Top-down Sun, Earth and Moon with an exaggerated elliptical lunar orbit.");
  draw();
}

$("show-distance").setAttribute("aria-pressed", String(showDistance));
$("show-distance").addEventListener("click", () => {
  showDistance = !showDistance;
  $("show-distance").setAttribute("aria-pressed", String(showDistance));
  try { localStorage.setItem("supermoon-show-distance", showDistance ? "1" : "0"); } catch {}
  draw();
});
$("diagram-view").addEventListener("click", () => setScale(false));
$("true-view").addEventListener("click", () => setScale(true));
$("extent").addEventListener("change", resetView);
$("reset-view").addEventListener("click", resetView);
for (const [id, delta] of [["zoom-out", -1], ["zoom-in", 1]]) {
  $(id).addEventListener("click", () => {
    zoomStep = Math.max(0, Math.min(3, zoomStep + delta));
    panX *= 2 ** delta;
    panY *= 2 ** delta;
    updateZoom();
    draw();
  });
}
orbit.addEventListener("pointerdown", event => {
  if (!trueScale || drag || event.button !== 0) return;
  drag = {id: event.pointerId, x: event.clientX - panX, y: event.clientY - panY};
  orbit.setPointerCapture(event.pointerId);
});
orbit.addEventListener("pointermove", event => {
  if (drag?.id !== event.pointerId) return;
  panX = event.clientX - drag.x;
  panY = event.clientY - drag.y;
  updateZoom();
  draw();
});
orbit.addEventListener("lostpointercapture", () => { drag = null; });

$("play").addEventListener("click", () => setPlaying(!playing));
$("jump-full").addEventListener("click", () => jump(0));
$("jump-perigee").addEventListener("click", () => jump(current.periDay));
$("jump-apogee").addEventListener("click", () => jump(current.apoDay));
slider.addEventListener("input", () => jump(Number(slider.value)));
yearPicker.addEventListener("change", () => applyFilters(true));
for (const [mode, button] of [["super", "super-only"], ["micro", "micro-only"], ["all", "show-all"]]) {
  $(button).addEventListener("click", () => {
    rankingKind = mode;
    applyFilters(false);
    window.dispatchEvent(new CustomEvent("lunar-ranking-change", {detail: mode}));
  });
}
$("more").addEventListener("click", () => {
  const previous = shown;
  shown += pageSize;
  renderRanking(previous);
  list.children[previous]?.querySelector("button")?.focus();
});
list.addEventListener("click", event => {
  const button = event.target.closest("button[data-epoch]");
  if (!button) return;
  selectEvent(byEpoch.get(Number(button.dataset.epoch)));
});
document.querySelector(".method-link").addEventListener("click", () => { $("method").open = true; });
$("range-label").textContent = rangeText;
document.title = `Supermoon Explorer · ${rangeText}`;
$("range-default").setAttribute("aria-pressed", String(!window.SUPERMOON_ADVANCED));
$("range-all").setAttribute("aria-pressed", String(Boolean(window.SUPERMOON_ADVANCED)));
$("load-status").textContent = "";
$("range-default").addEventListener("click", () => {
  if (window.SUPERMOON_ADVANCED) location.search = "";
});
$("range-all").addEventListener("click", () => {
  if (window.SUPERMOON_ADVANCED) return;
  const dialog = $("range-dialog");
  if (typeof dialog.showModal !== "function") {
    location.search = "?range=all";
    return;
  }
  dialog.returnValue = "";
  dialog.showModal();
});
$("range-dialog").addEventListener("close", () => {
  if ($("range-dialog").returnValue === "load") location.search = "?range=all";
});
new ResizeObserver(draw).observe(orbit);
selectEvent(current);
applyFilters(false);
