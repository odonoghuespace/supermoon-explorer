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

// The catalogue is in time order, so neighbouring full moons are neighbouring indices.
events.forEach((event, index) => { event.index = index; });
const moonMassFraction = 0.0121506; // Moon / (Earth + Moon), for the Earth–Moon barycentre
const astronomicalUnit = 149597870.7;

let current = ranked[0], time = 0, playing = false, lastFrame = 0, frameId = 0;
const pageSize = 100;
let rankingKind = "super", filtered = [], shown = pageSize;
// Animation views: "earth" (Earth fixed, exaggerated), "sun" (Sun fixed, exaggerated), "true" (true scale).
let viewMode = "earth";
// Replay: the timeline runs from a few full moons before the selected one to a few after.
let replayOn = false, windowStart = -15, windowEnd = 15, windowEvents = [], speed = 2, speedTouched = false;
// True-scale camera: the followed body, kilometres per pixel (as pixels per km) and a pan offset in km.
let lock = "earth", viewScale = 0, panX = 0, panY = 0;
const pointers = new Map();
let pinch = null;
const orbit = $("orbit"), phase = $("phase");
const ctx = orbit.getContext("2d"), face = phase.getContext("2d");
const images = {};
for (const name of ["earth", "moon", "sun"]) {
  images[name] = new Image();
  images[name].addEventListener("load", draw);
  images[name].src = `assets/${name}.webp`;
}

// Equirectangular maps let Earth and the Moon be drawn as seen from above the ecliptic.
const maps = {};
(() => {
  const script = document.createElement("script");
  script.src = "assets/maps.js?v=8";
  script.onload = () => {
    for (const [name, url] of Object.entries(window.SUPERMOON_MAPS || {})) {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const pen = canvas.getContext("2d");
        pen.drawImage(image, 0, 0);
        try {
          maps[name] = {width: canvas.width, height: canvas.height, data: pen.getImageData(0, 0, canvas.width, canvas.height).data};
          draw();
        } catch {
          // Without pixel access the flat illustrations are used instead.
        }
      };
      image.src = url;
    }
    delete window.SUPERMOON_MAPS;
  };
  document.head.append(script);
})();

function offsetLabel(event) {
  const offset = event.isMicro ? event.apoDay : event.periDay;
  const minutes = Math.round(Math.abs(offset) * 1440);
  if (!minutes) return event.isMicro ? "At apogee" : "At perigee";
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes / 60) % 24, mins = minutes % 60;
  const duration = [days && `${days}d`, hours && `${hours}h`, (mins || !days && !hours) && `${mins}m`].filter(Boolean).join(" ");
  return `${duration} ${offset > 0 ? "before" : "after"}`;
}

const typeOfEvent = event => event.isSuper ? "super" : event.isMicro ? "micro" : "other";
const typeName = {super: "Supermoon", micro: "Micromoon", other: "Full Moon"};
const typeColor = {super: "#ffb45e", micro: "#6fb6ff", other: "#9aa5b6"};

function selectEvent(event) {
  setPlaying(false);
  current = event;
  $("event-kind").textContent = typeName[typeOfEvent(event)];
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
  for (const button of list.querySelectorAll("button[data-epoch]")) {
    if (Number(button.dataset.epoch) === event.epoch) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  computeWindow();
  setTime(replayOn ? windowStart : 0);
  window.dispatchEvent(new Event("lunar-event-change"));
}

// Fetch every century of daily positions that the current timeline needs.
function loadWindow() {
  const needed = windowEvents.filter(event => !event.track);
  setReady(!needed.length);
  if (!needed.length) return Promise.resolve(true);
  const target = current;
  return Promise.all([...new Set(needed.map(event => event.chunk))].map(loadTracks)).then(() => {
    if (current !== target) return false;
    trailCache = null;
    setReady(windowEvents.every(event => event.track));
    setTime(time);
    return true;
  }, () => {
    if (current === target) $("sim-time").textContent = "Orbit data could not be loaded. Reload to try again.";
    return false;
  });
}

// Until the daily positions arrive, only the full Moon itself can be shown.
function setReady(ready) {
  for (const id of ["play", "timeline", "jump-perigee", "jump-apogee", "jump-full"]) $(id).disabled = !ready;
  orbit.classList.toggle("waiting", !ready);
}

const orbitsInput = input => Math.max(0, Math.min(13, Math.round(Number(input.value) || 0)));

function computeWindow() {
  if (replayOn) {
    const before = orbitsInput($("replay-before")), after = orbitsInput($("replay-after"));
    const first = events[Math.max(0, current.index - before)];
    const last = events[Math.min(events.length - 1, current.index + after)];
    windowEvents = events.slice(first.index, last.index + 1);
    windowStart = (first.epoch - current.epoch) / 1440;
    windowEnd = (last.epoch - current.epoch) / 1440;
    if (windowEnd - windowStart < 1) [windowStart, windowEnd] = [-15, 15];
  } else {
    windowEvents = [current];
    windowStart = -15;
    windowEnd = 15;
  }
  slider.min = windowStart;
  slider.max = windowEnd;
  trailCache = null;
  const percent = offset => `${(offset - windowStart) * 100 / (windowEnd - windowStart)}%`;
  const inWindow = offset => offset >= windowStart && offset <= windowEnd;
  $("perigee-marker").style.left = percent(current.periDay);
  $("perigee-marker").hidden = $("jump-perigee").hidden = !inWindow(current.periDay);
  $("apogee-marker").style.left = percent(current.apoDay);
  $("apogee-marker").hidden = $("jump-apogee").hidden = !inWindow(current.apoDay);
  $("full-marker").style.left = percent(0);
  const marks = $("replay-marks");
  marks.replaceChildren();
  const strip = $("replay-strip");
  strip.replaceChildren();
  strip.hidden = !replayOn;
  if (replayOn) {
    for (const event of windowEvents) {
      const offset = (event.epoch - current.epoch) / 1440;
      if (event !== current) {
        const mark = document.createElement("span");
        mark.className = `timeline-moon type-${typeOfEvent(event)}`;
        mark.style.left = percent(offset);
        marks.append(mark);
      }
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.offset = offset;
      button.className = `type-${typeOfEvent(event)}`;
      if (event === current) button.setAttribute("aria-current", "true");
      button.innerHTML = `<span class="strip-date"></span><span class="strip-type"></span><span class="strip-distance"></span>`;
      button.querySelector(".strip-date").textContent = dateOnly.format(event.date);
      button.querySelector(".strip-type").textContent = typeName[typeOfEvent(event)];
      button.querySelector(".strip-distance").textContent = `${km.format(event.distance)} km`;
      item.append(button);
      strip.append(item);
    }
  }
  $("time-start").textContent = replayOn ? dateOnly.format(new Date(windowEvents[0].epoch * minute)) : "−15 days";
  $("time-mid").textContent = replayOn ? "" : "Full Moon";
  $("time-end").textContent = replayOn ? dateOnly.format(new Date(windowEvents.at(-1).epoch * minute)) : "+15 days";
  slider.setAttribute("aria-label", replayOn ? "Time across the replayed orbits" : "Time relative to the full Moon");
  loadWindow();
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
  const index = Math.min(29, Math.max(0, Math.floor(offset + 15)));
  const fraction = offset + 15 - index;
  const a = track[index * trackStride + field], b = track[(index + 1) * trackStride + field];
  if (angular) return (a / 100 + fraction * wrap((b - a) / 100)) * radians;
  const before = track[Math.max(0, index - 1) * trackStride + field];
  const after = track[Math.min(30, index + 2) * trackStride + field];
  const slopeA = index === 0 ? b - a : (b - before) / 2;
  const slopeB = index === 29 ? b - a : (after - a) / 2;
  return a + fraction * (slopeA + fraction * (3 * (b - a) - 2 * slopeA - slopeB + fraction * (2 * (a - b) + slopeA + slopeB)));
}

// Each event's angles are stored relative to its own full-Moon longitude. That longitude (degrees, ecliptic
// of date) follows from Earth's heliocentric direction at full phase and the Sun's offset in the track.
function refOf(event) {
  if (event.ref === undefined || (event.refExact !== true && event.track)) {
    const earthLongitude = Math.atan2(event.earthXY[1], event.earthXY[0]) / radians;
    event.ref = earthLongitude - (event.track ? event.track[15 * trackStride + 5] / 100 : 0);
    event.refExact = Boolean(event.track);
  }
  return event.ref;
}

const offsetOf = (event, ms) => (ms - event.epoch * minute) / day;

// The loaded event whose ±15-day track is centred nearest to an instant.
function sourceEvent(ms) {
  const target = ms / minute;
  let low = 0, high = events.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (events[middle].epoch < target) low = middle + 1;
    else high = middle;
  }
  let best = null, bestGap = Infinity;
  for (const index of [low - 1, low, low + 1]) {
    const event = events[index];
    if (!event?.track) continue;
    const gap = Math.abs(offsetOf(event, ms));
    if (gap <= 15 && gap < bestGap) [best, bestGap] = [event, gap];
  }
  return best;
}

// Geocentric Moon and Sun at a time in days from the selected full Moon. Angles are in radians in the
// selected event's frame, where its full Moon lies at 0 (to the right on screen).
function sample(offset) {
  const ms = current.epoch * minute + offset * day;
  const event = !replayOn && current.track && Math.abs(offset) <= 15 ? current : sourceEvent(ms);
  if (!event) return null;
  const t = event === current ? offset : offsetOf(event, ms);
  const shift = (refOf(event) - refOf(current)) * radians;
  const track = event.track;
  let moonApp = shift + interpolate(track, t, 0, true);
  let moonGeo = shift + interpolate(track, t, 3, true);
  let lat = interpolate(track, t, 4, false) * radians / 100;
  let dist = interpolate(track, t, 1, false);
  if (event === current) {
    if (sameInstant(t, 0)) {
      moonApp = 0;
      dist = current.distance;
    } else if (sameInstant(t, current.periDay)) {
      moonApp = current.periAngle * radians;
      [moonGeo, lat] = [current.apsides[0] * radians, current.apsides[1] * radians];
      dist = current.perigee;
    } else if (sameInstant(t, current.apoDay)) {
      moonApp = current.apoAngle * radians;
      [moonGeo, lat] = [current.apsides[2] * radians, current.apsides[3] * radians];
      dist = current.apogee;
    }
  }
  return {
    ms, moonApp, moonGeo, lat, dist,
    sunApp: shift + Math.PI + interpolate(track, t, 2, true),
    sunGeo: shift + Math.PI + interpolate(track, t, 5, true),
    sunRange: interpolate(track, t, 6, false),
  };
}

// True-scale exaggeration, 0 (true) to 1. It enlarges the Moon's orbit relative to Earth's distance from the
// Sun (by moving the Sun in, or, when following the Sun, by enlarging the Moon's orbit), stretches the Moon's
// distance about its mean, and sets a minimum on-screen size for the bodies.
let exaggeration = 0;
const meanLunarDistance = 384400;
function exaggerationFactors() {
  const t = viewMode === "true" ? exaggeration : 0;
  return {t, orbit: (lock === "sun" ? 75 : 220) ** t, stretch: 1 + 4.5 * t};
}

// Heliocentric positions in km, in the same rotated ecliptic frame (with any exaggeration applied).
function world(state) {
  const {orbit: factor, stretch} = exaggerationFactors();
  const sunRange = lock === "sun" ? state.sunRange : state.sunRange / factor;
  const distance = (meanLunarDistance + (state.dist - meanLunarDistance) * stretch) * (lock === "sun" ? factor : 1);
  const earth = [-sunRange * Math.cos(state.sunGeo), -sunRange * Math.sin(state.sunGeo)];
  const reach = distance * Math.cos(state.lat);
  const moon = [earth[0] + reach * Math.cos(state.moonGeo), earth[1] + reach * Math.sin(state.moonGeo)];
  const bary = [earth[0] + (moon[0] - earth[0]) * moonMassFraction, earth[1] + (moon[1] - earth[1]) * moonMassFraction];
  return {sun: [0, 0], earth, moon, bary};
}

function motion() {
  const state = sample(time);
  if (!state) return {direction: 0, sun: Math.PI, elongation: Math.PI, distance: current.distance, illumination: 1, state: null};
  const elongation = !replayOn && sameInstant(time, 0) ? Math.PI : ((state.moonApp - state.sunApp) % tau + tau) % tau;
  return {direction: state.moonApp, sun: state.sunApp, elongation, distance: state.dist,
    illumination: (1 - Math.cos(elongation)) / 2, state};
}

// Samples across the timeline, cached until the event or window changes.
let trailCache = null;
function trail() {
  const key = `${current.epoch}:${windowStart}:${windowEnd}:${replayOn}`;
  if (trailCache?.key === key) return trailCache.points;
  const step = Math.max(.1, (windowEnd - windowStart) / 2000);
  const points = [];
  for (let offset = windowStart; offset <= windowEnd + 1e-9; offset += step) {
    const state = sample(offset);
    if (state) points.push({offset, state});
  }
  trailCache = {key, points};
  return points;
}

// The schematic perigee direction: fixed for one month, following the apse line across a replay.
function schematicAxis(offset) {
  if (!replayOn) return current.periAngle * radians;
  const axisOf = event => (refOf(event) - refOf(current) + apseAxis(event)) * radians;
  const times = windowEvents.map(event => (event.epoch - current.epoch) / 1440);
  if (offset <= times[0]) return axisOf(windowEvents[0]);
  for (let index = 1; index < times.length; index++) {
    if (offset <= times[index]) {
      const a = axisOf(windowEvents[index - 1]), b = axisOf(windowEvents[index]);
      const fraction = (offset - times[index - 1]) / (times[index] - times[index - 1]);
      return a + fraction * wrap((b - a) / radians) * radians;
    }
  }
  return axisOf(windowEvents.at(-1));
}

function circle(painter, x, y, radius) {
  painter.beginPath();
  painter.arc(x, y, Math.max(0, radius), 0, tau);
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

// Orthographic sphere rendering. A grid of unit vectors on the visible hemisphere (x right, y up, z toward
// the viewer, which is ecliptic north) is rotated into the body's own frame and looked up in its map.
const grids = new Map();
function sphereGrid(size) {
  if (!grids.has(size)) {
    const count = size * size;
    const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count);
    const alpha = new Uint8ClampedArray(count);
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        const index = row * size + column;
        let sx = (column + .5) / size * 2 - 1, sy = 1 - (row + .5) / size * 2;
        const r = Math.hypot(sx, sy);
        alpha[index] = Math.max(0, Math.min(1, (1 - r) * size / 2 + .5)) * 255;
        if (r > 1) [sx, sy] = [sx / r, sy / r];
        x[index] = sx;
        y[index] = sy;
        z[index] = Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy));
      }
    }
    grids.set(size, {x, y, z, alpha});
  }
  return grids.get(size);
}
const sphereCanvas = document.createElement("canvas"), spherePen = sphereCanvas.getContext("2d");

function paintSphere(painter, name, cx, cy, radius, matrix, sunAngle) {
  const map = maps[name];
  if (!map) {
    globe(painter, name, cx, cy, radius, sunAngle);
    return;
  }
  if (radius < 1.6) {
    circle(painter, cx, cy, Math.max(radius, .8));
    painter.fillStyle = name === "earth" ? "#5d9be0" : "#cfcac2";
    painter.fill();
    return;
  }
  const size = Math.max(8, Math.min(480, Math.round(radius * 2 * pixelRatio())));
  const grid = sphereGrid(size);
  if (sphereCanvas.width !== size) sphereCanvas.width = sphereCanvas.height = size;
  const image = spherePen.createImageData(size, size), out = image.data;
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix;
  const lx = Math.cos(sunAngle), ly = Math.sin(sunAngle);
  const width = map.width, height = map.height, source = map.data;
  for (let index = 0; index < size * size; index++) {
    const alpha = grid.alpha[index];
    if (!alpha) continue;
    const x = grid.x[index], y = grid.y[index], z = grid.z[index];
    const bx = m00 * x + m01 * y + m02 * z, by = m10 * x + m11 * y + m12 * z, bz = m20 * x + m21 * y + m22 * z;
    const u = Math.min(width - 1, Math.max(0, Math.floor((Math.atan2(by, bx) / tau + .5) * width)));
    const v = Math.min(height - 1, Math.max(0, Math.floor((.5 - Math.asin(Math.max(-1, Math.min(1, bz))) / Math.PI) * height)));
    const texel = (v * width + u) * 4, pixel = index * 4;
    const d = x * lx + y * ly;
    const day = d <= -.05 ? 0 : d >= .1 ? 1 : (d + .05) / .15;
    const light = .1 + (.32 + .78 * Math.max(0, d) - .1) * day;
    out[pixel] = source[texel] * light;
    out[pixel + 1] = source[texel + 1] * light;
    out[pixel + 2] = source[texel + 2] * light;
    out[pixel + 3] = alpha;
  }
  spherePen.putImageData(image, 0, 0);
  painter.drawImage(sphereCanvas, cx - radius, cy - radius, radius * 2, radius * 2);
}

// Screen to Earth-fixed coordinates: screen x points to the selected full Moon's ecliptic longitude,
// then ecliptic to equator (obliquity of date), then the equator turned by Greenwich sidereal time.
function earthMatrix(ms) {
  const days = ms / day + 2440587.5 - 2451545, centuries = days / 36525;
  const gmst = (280.46061837 + 360.98564736629 * days + .000387933 * centuries * centuries) * radians;
  const obliquity = (23.439291 - .0130042 * centuries) * radians;
  const r = refOf(current) * radians;
  const [cr, sr, ce, se, cg, sg] = [Math.cos(r), Math.sin(r), Math.cos(obliquity), Math.sin(obliquity), Math.cos(gmst), Math.sin(gmst)];
  const ecliptic = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  const equator = [1, 0, 0, 0, ce, -se, 0, se, ce];
  const spin = [cg, sg, 0, -sg, cg, 0, 0, 0, 1];
  return multiply(spin, multiply(equator, ecliptic));
}

// The Moon keeps its near side (longitude 0) toward Earth; its axis is close to ecliptic north.
function moonMatrix(towardEarth) {
  const c = Math.cos(towardEarth), s = Math.sin(towardEarth);
  return [c, s, 0, -s, c, 0, 0, 0, 1];
}

function multiply(a, b) {
  const out = new Array(9);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      out[row * 3 + column] = a[row * 3] * b[column] + a[row * 3 + 1] * b[3 + column] + a[row * 3 + 2] * b[6 + column];
    }
  }
  return out;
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
    // Too close on screen for a line: label beside Earth instead.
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

// A polyline split at the current time: travelled part brighter, the rest faint.
// fade scales both parts' opacity (the Moon's track is drawn at a quarter strength).
function drawTrail(points, project, rgb, width = 1.25, fade = 1) {
  for (const past of [false, true]) {
    ctx.beginPath();
    let started = false;
    for (const point of points) {
      if (past ? point.offset > time + 1e-6 : point.offset < time - 1e-6) continue;
      const [x, y] = project(point);
      if (!started) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      started = true;
    }
    const state = past && started ? sample(time) : null;
    if (state) ctx.lineTo(...project({offset: time, state}));
    ctx.lineWidth = width;
    ctx.strokeStyle = `rgba(${rgb},${(past ? .85 : .3) * fade})`;
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}

// Full moons on the timeline, as dots: filled once passed, hollow before.
function drawFullMoonMarks(project) {
  for (const event of windowEvents) {
    const offset = (event.epoch - current.epoch) / 1440;
    const state = sample(offset);
    if (!state) continue;
    const [x, y] = project({offset, state});
    circle(ctx, x, y, event === current ? 5 : 4);
    if (offset <= time + 1e-6) {
      ctx.fillStyle = typeColor[typeOfEvent(event)];
      ctx.fill();
    } else {
      ctx.strokeStyle = typeColor[typeOfEvent(event)];
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    if (event === current) {
      circle(ctx, x, y, 8.5);
      ctx.strokeStyle = "#f4f4f0";
      ctx.stroke();
    }
  }
}

function formatSpan(kilometres) {
  if (kilometres >= .05 * astronomicalUnit) return `${(kilometres / astronomicalUnit).toFixed(kilometres >= astronomicalUnit ? 1 : 2)} AU`;
  if (kilometres >= 1e6) return `${(kilometres / 1e6).toFixed(1)} million km`;
  return `${km.format(kilometres)} km`;
}

function scaleLimits(width, height) {
  const size = Math.min(width, height);
  return [size / (2.6 * astronomicalUnit), size * .9 / (2 * radii.moon)];
}

function defaultScale(width, height) {
  return lock === "sun" ? Math.min(width, height) * .44 / (1.017 * astronomicalUnit)
    : Math.min(width * .75, height * .75) / 830000;
}

const lockName = {earth: "Earth", moon: "Moon", sun: "Sun", bary: "Earth–Moon barycentre"};

function drawTrueScale(position, width, height) {
  const state = position.state;
  if (!state) {
    diagramLabel("Loading orbit data…", width / 2, height / 2, "#c9d9ef");
    return;
  }
  if (!viewScale) viewScale = defaultScale(width, height);
  const [low, high] = scaleLimits(width, height);
  viewScale = Math.min(high, Math.max(low, viewScale));
  const now = world(state);
  const {t: exaggerated, orbit: factor} = exaggerationFactors();
  const lunarOnScreen = Math.hypot(now.moon[0] - now.earth[0], now.moon[1] - now.earth[1]) * viewScale;
  // Drawn radii: true size, or a minimum that grows with the exaggeration slider.
  // Following the Sun, Earth and the Moon sit close together, so their minimum sizes are halved.
  const small = lock === "sun" ? .45 : 1;
  const drawnRadius = {
    sun: Math.max(radii.sun * viewScale / (lock === "sun" ? 1 : factor), exaggerated * Math.min(34, width * .071)),
    earth: Math.max(radii.earth * viewScale, exaggerated * small * Math.min(26, width * .048)),
    moon: Math.max(radii.moon * viewScale, exaggerated * small * Math.min(15, width * .031) * meanLunarDistance / state.dist),
  };
  const camera = [now[lock][0] + panX, now[lock][1] + panY];
  const toScreen = ([x, y]) => [width / 2 + (x - camera[0]) * viewScale, height / 2 - (y - camera[1]) * viewScale];
  // Paths are drawn in the followed body's frame, anchored at its position now.
  const relative = (point, body) => {
    const p = world(point.state);
    return toScreen([p[body][0] - p[lock][0] + now[lock][0], p[body][1] - p[lock][1] + now[lock][1]]);
  };
  const visible = ([x, y], margin = 0) => x >= margin && x <= width - margin && y >= margin && y <= height - margin;
  const points = trail();
  for (const [body, rgb] of [["sun", "255,202,125"], ["earth", "111,168,232"], ["moon", "214,219,228"]]) {
    if (body !== lock) drawTrail(points, point => relative(point, body), rgb, 1.25, body === "moon" ? moonTrackFade : 1);
  }
  // Following the Moon, the full-Moon marks show where Earth was instead.
  drawFullMoonMarks(point => relative(point, lock === "moon" ? "earth" : "moon"));
  // Perigee and apogee of the selected event, once the Moon's orbit is big enough on screen to show them.
  for (const [name, offset, color] of [["Perigee", current.periDay, "#ffcb86"], ["Apogee", current.apoDay, "#b6c8e4"]]) {
    if (offset < windowStart || offset > windowEnd || lock === "moon" || lunarOnScreen < 45) continue;
    const apsis = sample(offset);
    if (!apsis) continue;
    const point = relative({offset, state: apsis}, "moon");
    if (!visible(point, 5)) continue;
    circle(ctx, ...point, 3);
    ctx.fillStyle = color;
    ctx.fill();
    const moonNow = toScreen(now.moon);
    const onMoon = Math.hypot(point[0] - moonNow[0], point[1] - moonNow[1]) < drawnRadius.moon + 20;
    diagramLabel(name, point[0], point[1] - 14 - (onMoon ? drawnRadius.moon + 6 : 0), color);
  }

  const screen = {sun: toScreen(now.sun), earth: toScreen(now.earth), moon: toScreen(now.moon), bary: toScreen(now.bary)};
  const sunAngle = state.sunApp;
  const origin = visible(screen.earth) ? screen.earth : [width / 2, height / 2];
  if (!visible(screen.sun, 12)) {
    segment(ctx, origin, screen.sun, "#ffca7d55", [7, 6]);
    const dx = screen.sun[0] - origin[0], dy = screen.sun[1] - origin[1], length = Math.hypot(dx, dy) || 1;
    const ux = dx / length, uy = dy / length;
    const reach = Math.min(ux >= 0 ? (width - 25 - origin[0]) / (ux || 1e-9) : (25 - origin[0]) / ux,
      uy >= 0 ? (height - 25 - origin[1]) / (uy || 1e-9) : (25 - origin[1]) / uy);
    const tip = [origin[0] + reach * ux, origin[1] + reach * uy];
    segment(ctx, tip, [tip[0] - 8 * ux + 4 * uy, tip[1] - 8 * uy - 4 * ux], "#ffcb86");
    segment(ctx, tip, [tip[0] - 8 * ux - 4 * uy, tip[1] - 8 * uy + 4 * ux], "#ffcb86");
    diagramLabel("Sun direction", tip[0], tip[1] + 17, "#ffcb86");
  } else {
    segment(ctx, screen.sun, screen.earth, "#ffca7d55", [7, 6]);
  }

  const merged = Math.hypot(screen.earth[0] - screen.moon[0], screen.earth[1] - screen.moon[1]) < 14;
  const toEarth = Math.atan2(-(screen.earth[1] - screen.moon[1]), screen.earth[0] - screen.moon[0]);
  for (const [name, color] of [["sun", "#ffd095"], ["earth", "#c9d9ef"], ["moon", "#eef0f2"]]) {
    const point = screen[name], radius = drawnRadius[name];
    if (!visible(point, -radius)) continue;
    if (name === "sun") globe(ctx, "sun", ...point, Math.max(radius, 3));
    else paintSphere(ctx, name, ...point, radius, name === "earth" ? earthMatrix(state.ms) : moonMatrix(toEarth), sunAngle);
    if (name === "moon" && merged) continue;
    if (radius < 1.3) {
      const [x, y] = point;
      segment(ctx, [x - 5, y], [x + 5, y], color);
      segment(ctx, [x, y - 5], [x, y + 5], color);
    }
    const caption = name === "sun" ? "Sun" : name === "earth" ? (merged ? "Earth and Moon" : "Earth")
      : !replayOn && sameInstant(time, 0) ? "Full Moon" : "Moon";
    const crowded = name === "sun" && Math.hypot(point[0] - screen.earth[0], point[1] - screen.earth[1]) < 70;
    const gap = Math.hypot(screen.moon[0] - screen.earth[0], screen.moon[1] - screen.earth[1]);
    if (!merged && gap < 90 && name !== "sun") {
      // Earth and Moon close together: label each on the side away from the other.
      const ux = (screen.moon[0] - screen.earth[0]) / gap, uy = (screen.moon[1] - screen.earth[1]) / gap;
      const sign = name === "moon" ? 1 : -1, reach = Math.max(radius, 4) + 16;
      diagramLabel(caption, point[0] + sign * ux * (reach + 14), point[1] + sign * uy * reach, color);
      continue;
    }
    diagramLabel(caption, point[0], crowded ? point[1] - Math.max(radius, 4) - 13 : point[1] + Math.max(radius, 4) + 13, color);
  }
  if (lock === "bary" && drawnRadius.earth > 4) {
    const [x, y] = screen.bary;
    segment(ctx, [x - 6, y], [x + 6, y], "#9fd8c4");
    segment(ctx, [x, y - 6], [x, y + 6], "#9fd8c4");
  }
  if (showDistance && visible(screen.earth, -20)) {
    drawDistance(screen.earth, screen.moon, state.dist, drawnRadius.earth, drawnRadius.moon, 28);
  }

  const maxScale = Math.min(width * .24, 135) / viewScale;
  const power = 10 ** Math.floor(Math.log10(maxScale));
  const units = (maxScale >= 5 * power ? 5 : maxScale >= 2 * power ? 2 : 1) * power;
  const first = [20, height - 13], last = [20 + units * viewScale, height - 13];
  // A scale bar only means something at true scale.
  if (!exaggerated) {
    segment(ctx, first, last, "#c9d9ef");
    for (const [x, y] of [first, last]) segment(ctx, [x, y - 3], [x, y + 3], "#c9d9ef");
    diagramLabel(formatSpan(units), (first[0] + last[0]) / 2, first[1] - 10, "#c9d9ef");
  }
  $("zoom-level").textContent = formatSpan(width / viewScale);
  $("zoom-out").disabled = viewScale <= low * 1.0001;
  $("zoom-in").disabled = viewScale >= high * .9999;
  const caption = exaggerated
    ? `Exaggerated ×${Math.round(factor)}: ${lock === "sun" ? "the Moon’s orbit is enlarged" : "the Sun is drawn closer"}, the orbit is stretched and the bodies are enlarged · Following the ${lockName[lock]}`
    : `True scale · Following the ${lockName[lock]}, paths drawn relative to it · Scroll or pinch to zoom, drag to pan`;
  $("exaggeration-level").textContent = exaggerated ? `×${Math.round(factor)}` : "True";
  if ($("true-caption").textContent !== caption) $("true-caption").textContent = caption;
}

function drawSunGlow(sun, sunRadius, width, height) {
  const glow = ctx.createRadialGradient(sun[0], sun[1], sunRadius * .48, sun[0], sun[1], sunRadius * 3.6);
  glow.addColorStop(0, "#ffc78990");
  glow.addColorStop(.4, "#ffb87417");
  glow.addColorStop(1, "#ffb87400");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

// Earth fixed, exaggerated: the Moon on a stretched oval, the Sun's direction to the left of the full Moon.
function drawEarthFixed(position, width, height) {
  const earth = [width * .57, height * .51];
  // Real eccentricity is about 0.055; 0.3 keeps the oval visible without overdoing it.
  const e = .3, a = Math.min(width * .37, height * .5 - 25) / (1 + e);
  const axis = schematicAxis(time);
  const coords = (direction, radius) => [earth[0] + Math.cos(direction) * radius, earth[1] - Math.sin(direction) * radius];
  const onOrbit = direction => coords(direction, a * (1 - e * e) / (1 + e * Math.cos(direction - axis)));
  const sun = coords(position.sun, width * .46);
  const sunlightReach = onOrbit(position.sun + Math.PI);
  const perigee = onOrbit(axis), apogee = onOrbit(axis + Math.PI);
  const moon = onOrbit(position.direction), full = onOrbit(0);
  const sunRadius = Math.min(34, width * .071), earthRadius = Math.min(26, width * .048);
  const moonRadius = Math.min(15, width * .031) * 384400 / position.distance;

  drawSunGlow(sun, sunRadius, width, height);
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
  if (replayOn) {
    drawFullMoonMarks(({state}) => onOrbit(state.moonApp));
  } else if (!sameInstant(time, 0) && Math.hypot(moon[0] - full[0], moon[1] - full[1]) > moonRadius + 4) {
    ctx.strokeStyle = "#e0e7f9a0";
    ctx.setLineDash([3, 3]);
    circle(ctx, ...full, moonRadius + 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  globe(ctx, "sun", ...sun, sunRadius);
  paintSphere(ctx, "earth", ...earth, earthRadius, earthMatrix(position.state?.ms ?? current.epoch * minute), position.sun);
  circle(ctx, ...earth, earthRadius + .65);
  ctx.strokeStyle = "#71a6d986";
  ctx.stroke();
  paintSphere(ctx, "moon", ...moon, moonRadius, moonMatrix(position.direction + Math.PI), position.sun);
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
    if (Math.abs(x - sun[0]) < sunRadius + 34 && y > sun[1] - sunRadius - 12 && y < sun[1] + sunRadius + 28) [x, y] = [point[0], point[1] - 17];
    diagramLabel(text, x, y, color);
  };
  apsisLabel("Perigee", perigee, axis, "#ffcb86");
  apsisLabel("Apogee", apogee, axis + Math.PI, "#b6c8e4");
  diagramLabel(!replayOn && sameInstant(time, 0) ? "Full Moon" : "Moon", moon[0], moon[1] + moonRadius + 13, "#eef0f2");
  if (showDistance) drawDistance(earth, moon, position.distance, earthRadius, moonRadius);
  setCaption("Earth fixed · The Moon’s orbit is stretched and the bodies are enlarged.");
}

const moonEnlargement = 75;
const moonTrackFade = .25;

// Sun fixed, exaggerated: Earth on its orbit with the Moon's orbit enlarged around it.
function drawSunFixed(position, width, height) {
  const state = position.state;
  if (!state) {
    diagramLabel("Loading orbit data…", width / 2, height / 2, "#c9d9ef");
    return;
  }
  const centre = [width / 2, height / 2];
  const ring = (Math.min(width / 2, height / 2) - 22) / (1 + .26 * 1.3);
  const lunar = ring * .26, e = .3;
  const scaleRing = state => ring * state.sunRange / astronomicalUnit;
  const earthAt = state => {
    const r = scaleRing(state);
    return [centre[0] - r * Math.cos(state.sunGeo), centre[1] + r * Math.sin(state.sunGeo)];
  };
  const moonAt = (state, offset) => {
    const [x, y] = earthAt(state), axis = schematicAxis(offset);
    const r = lunar * (1 - e * e) / (1 + e * Math.cos(state.moonApp - axis));
    return [x + r * Math.cos(state.moonApp), y - r * Math.sin(state.moonApp)];
  };
  // Earth's orbit, with the solstice and equinox directions.
  circle(ctx, ...centre, ring);
  ctx.strokeStyle = "#2f3e55";
  ctx.stroke();
  const reference = refOf(current) * radians;
  for (const [longitude, name] of [[0, "Sep equinox"], [90, "Dec solstice"], [180, "Mar equinox"], [270, "Jun solstice"]]) {
    const angle = longitude * radians - reference;
    const x = centre[0] + Math.cos(angle) * (ring + 2), y = centre[1] - Math.sin(angle) * (ring + 2);
    segment(ctx, [centre[0] + Math.cos(angle) * (ring - 5), centre[1] - Math.sin(angle) * (ring - 5)], [x + Math.cos(angle) * 3, y - Math.sin(angle) * 3], "#4a5b75");
    ctx.save();
    ctx.font = "11px system-ui";
    ctx.fillStyle = "#7f8da3";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Labels sit between the Sun and the orbit, when there is room for them.
    if (ring * .5 - Math.min(26, width * .05) > 32) ctx.fillText(name, centre[0] + Math.cos(angle) * ring * .5, centre[1] - Math.sin(angle) * ring * .5);
    ctx.restore();
  }
  const points = trail();
  drawTrail(points, ({state}) => earthAt(state), "111,168,232", 1.5);
  drawTrail(points, ({state, offset}) => moonAt(state, offset), "214,219,228", 1.25, moonTrackFade);
  drawFullMoonMarks(({state, offset}) => moonAt(state, offset));

  const sunRadius = Math.min(26, width * .05), earthRadius = Math.min(12, width * .024);
  const moonRadius = Math.min(7, width * .015) * 384400 / state.dist;
  const earth = earthAt(state), moon = moonAt(state, time);
  drawSunGlow(centre, sunRadius, width, height);
  segment(ctx, centre, [earth[0] + (earth[0] - centre[0]) * .35, earth[1] + (earth[1] - centre[1]) * .35], "#ffca7d50", [6, 6]);
  // The Moon's schematic orbit around Earth now.
  ctx.beginPath();
  const axis = schematicAxis(time);
  for (let index = 0; index <= 120; index++) {
    const direction = index / 120 * tau, r = lunar * (1 - e * e) / (1 + e * Math.cos(direction - axis));
    const point = [earth[0] + r * Math.cos(direction), earth[1] - r * Math.sin(direction)];
    if (index) ctx.lineTo(...point);
    else ctx.moveTo(...point);
  }
  ctx.strokeStyle = "#83a6d355";
  ctx.stroke();
  const perigee = [earth[0] + lunar * (1 - e) * Math.cos(axis), earth[1] - lunar * (1 - e) * Math.sin(axis)];
  circle(ctx, ...perigee, 3);
  ctx.fillStyle = "#ffcb86";
  ctx.fill();
  globe(ctx, "sun", ...centre, sunRadius);
  paintSphere(ctx, "earth", ...earth, earthRadius, earthMatrix(state.ms), state.sunApp);
  paintSphere(ctx, "moon", ...moon, moonRadius, moonMatrix(state.moonApp + Math.PI), state.sunApp);
  diagramLabel("Sun", centre[0], centre[1] + sunRadius + 15, "#ffd095");
  // Labels on opposite sides, away from each other.
  const apart = Math.hypot(moon[0] - earth[0], moon[1] - earth[1]) || 1;
  const ux = (moon[0] - earth[0]) / apart, uy = (moon[1] - earth[1]) / apart;
  diagramLabel("Earth", earth[0] - ux * (earthRadius + 16), earth[1] - uy * (earthRadius + 13), "#c9d9ef");
  diagramLabel(!replayOn && sameInstant(time, 0) ? "Full Moon" : "Moon", moon[0] + ux * (moonRadius + 22), moon[1] + uy * (moonRadius + 12), "#eef0f2");
  if (showDistance) drawDistance(earth, moon, state.dist, earthRadius, moonRadius);
  setCaption(`Sun fixed · The Moon’s orbit is enlarged about ${moonEnlargement}× and stretched, so its path loops. At true scale it never loops: try True scale following the Sun.`);
}

function setCaption(text) {
  if ($("diagram-caption").textContent !== text) $("diagram-caption").textContent = text;
}

// Pixel ratio for drawing: the screen's, or higher while a PNG is being exported.
let exportRatio = 0;
const pixelRatio = () => exportRatio || Math.min(2, window.devicePixelRatio || 1);
const author = "Dr James O’Donoghue";

function signature(painter, width, height, top = false) {
  painter.save();
  painter.font = `500 ${width < 460 ? 10 : 11}px system-ui`;
  painter.textAlign = "right";
  painter.textBaseline = top ? "top" : "bottom";
  painter.fillStyle = "rgba(201, 217, 239, .4)";
  painter.fillText(author, width - 10, top ? 7 : height - 6);
  painter.restore();
}

function drawOrbit(position) {
  const width = orbit.clientWidth, height = orbit.clientHeight;
  if (!width || !height) return;
  const dpr = pixelRatio();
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
  if (viewMode === "true") drawTrueScale(position, width, height);
  else if (viewMode === "sun") drawSunFixed(position, width, height);
  else drawEarthFixed(position, width, height);
  signature(ctx, width, height);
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
  time = Math.min(windowEnd, Math.max(windowStart, offset));
  slider.value = time;
  const moment = new Date(current.epoch * minute + time * day);
  const ready = windowEvents.every(event => event.track);
  const label = `${dateOnly.format(moment)} · ${clockTime.format(moment)} UT${ready ? "" : " · loading orbit…"}`;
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
  if (replayOn) {
    for (const button of $("replay-strip").querySelectorAll("button")) {
      button.classList.toggle("passed", Number(button.dataset.offset) <= time + 1e-6);
    }
  }
  drawOrbit(positions);
  drawPhase(positions);
}

function frame(now) {
  if (!playing || !windowEvents.every(event => event.track)) return;
  if (lastFrame) setTime(time + Math.min(.1, (now - lastFrame) / 1000) * speed);
  lastFrame = now;
  if (time >= windowEnd) setPlaying(false);
  else frameId = requestAnimationFrame(frame);
}

function setPlaying(active) {
  if (playing === active) return;
  playing = active;
  $("play").textContent = active ? "Pause" : replayOn ? "Play replay" : "Play orbit";
  if (active) {
    if ((!replayOn && sameInstant(time, 0)) || time >= windowEnd - 1e-6) setTime(windowStart);
    lastFrame = 0;
    frameId = requestAnimationFrame(frame);
  } else cancelAnimationFrame(frameId);
}

function jump(offset) {
  setPlaying(false);
  setTime(offset);
}

function setReplay(active) {
  replayOn = active;
  $("replay").setAttribute("aria-pressed", String(active));
  $("replay").textContent = active ? "Replay on" : "Replay orbits";
  if (active && !speedTouched) {
    speed = 5;
    $("speed").value = "5";
  } else if (!active && !speedTouched) {
    speed = 2;
    $("speed").value = "2";
  }
  setPlaying(false);
  computeWindow();
  setTime(active ? windowStart : 0);
  $("play").textContent = active ? "Play replay" : "Play orbit";
  if (active) {
    const target = current;
    loadWindow().then(ready => {
      if (ready && replayOn && current === target) setPlaying(true);
    });
  }
}

function resetView() {
  panX = panY = 0;
  viewScale = 0;
  draw();
}

function zoomAt(factor, x, y) {
  const width = orbit.clientWidth, height = orbit.clientHeight;
  if (!viewScale) viewScale = defaultScale(width, height);
  const [low, high] = scaleLimits(width, height);
  const next = Math.min(high, Math.max(low, viewScale * factor));
  // Keep the point under the cursor in place.
  panX += (x - width / 2) * (1 / viewScale - 1 / next);
  panY -= (y - height / 2) * (1 / viewScale - 1 / next);
  viewScale = next;
  draw();
}

function setView(mode) {
  viewMode = mode;
  for (const [id, value] of [["view-earth", "earth"], ["view-sun", "sun"], ["view-true", "true"]]) {
    $(id).setAttribute("aria-pressed", String(mode === value));
  }
  const scaled = mode === "true";
  $("true-controls").hidden = $("true-caption").hidden = !scaled;
  $("diagram-caption").hidden = scaled;
  orbit.classList.toggle("pannable", scaled);
  orbit.setAttribute("aria-label", {
    earth: "Top-down Sun, Earth and Moon with Earth fixed and an exaggerated elliptical lunar orbit.",
    sun: "Top-down view with the Sun fixed, Earth on its orbit and an enlarged lunar orbit.",
    true: "True-scale projection of the Sun, Earth and Moon onto the ecliptic.",
  }[mode]);
  draw();
}

$("show-distance").checked = showDistance;
$("show-distance").addEventListener("change", () => {
  showDistance = $("show-distance").checked;
  try { localStorage.setItem("supermoon-show-distance", showDistance ? "1" : "0"); } catch {}
  draw();
});
$("view-earth").addEventListener("click", () => setView("earth"));
$("view-sun").addEventListener("click", () => setView("sun"));
$("view-true").addEventListener("click", () => setView("true"));
$("lock").addEventListener("change", () => {
  lock = $("lock").value;
  panX = panY = 0;
  draw();
});
$("reset-view").addEventListener("click", resetView);
$("exaggeration").addEventListener("input", () => {
  exaggeration = Number($("exaggeration").value) / 100;
  draw();
});
$("save-orbit").addEventListener("click", () => {
  const moment = new Date(current.epoch * minute + time * day);
  const viewName = {earth: "Earth fixed", sun: "Sun fixed", true: exaggeration ? "True scale, exaggerated" : "True scale"}[viewMode];
  exportRatio = 3;
  draw();
  savePNG(orbit, orbit.clientWidth, orbit.clientHeight, [
    `${typeName[typeOfEvent(current)]} · ${dateOnly.format(current.date)} · full Moon ${km.format(current.distance)} km from Earth`,
    `Shown: ${dateOnly.format(moment)} ${clockTime.format(moment)} UT · Earth–Moon ${km.format(motion().distance)} km · ${viewName}`,
  ], `supermoon-explorer-${current.date.toISOString().slice(0, 10)}-${viewMode}.png`);
  exportRatio = 0;
  draw();
});
$("zoom-in").addEventListener("click", () => zoomAt(2, orbit.clientWidth / 2, orbit.clientHeight / 2));
$("zoom-out").addEventListener("click", () => zoomAt(.5, orbit.clientWidth / 2, orbit.clientHeight / 2));
orbit.addEventListener("wheel", event => {
  if (viewMode !== "true") return;
  event.preventDefault();
  const box = orbit.getBoundingClientRect();
  const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
  zoomAt(Math.exp(-delta * .0022), event.clientX - box.left, event.clientY - box.top);
}, {passive: false});
orbit.addEventListener("dblclick", () => { if (viewMode === "true") resetView(); });
orbit.addEventListener("pointerdown", event => {
  if (viewMode !== "true" || (event.pointerType === "mouse" && event.button !== 0)) return;
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  orbit.setPointerCapture(event.pointerId);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
});
orbit.addEventListener("pointermove", event => {
  if (!pointers.has(event.pointerId)) return;
  const [x0, y0] = pointers.get(event.pointerId);
  pointers.set(event.pointerId, [event.clientX, event.clientY]);
  if (!viewScale) viewScale = defaultScale(orbit.clientWidth, orbit.clientHeight);
  if (pointers.size === 1) {
    panX -= (event.clientX - x0) / viewScale;
    panY += (event.clientY - y0) / viewScale;
    draw();
  } else if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()];
    const spread = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const box = orbit.getBoundingClientRect();
    zoomAt(spread / pinch, (a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top);
    pinch = spread;
  }
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  orbit.addEventListener(type, event => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
  });
}

$("play").addEventListener("click", () => setPlaying(!playing));
$("jump-full").addEventListener("click", () => jump(0));
$("jump-perigee").addEventListener("click", () => jump(current.periDay));
$("jump-apogee").addEventListener("click", () => jump(current.apoDay));
slider.addEventListener("input", () => jump(Number(slider.value)));
$("replay").addEventListener("click", () => setReplay(!replayOn));
for (const id of ["replay-before", "replay-after"]) {
  $(id).addEventListener("change", () => {
    $(id).value = orbitsInput($(id));
    if (!replayOn) return;
    setPlaying(false);
    computeWindow();
    setTime(windowStart);
  });
}
$("replay-strip").addEventListener("click", event => {
  const button = event.target.closest("button[data-offset]");
  if (button) jump(Number(button.dataset.offset));
});
$("speed").addEventListener("change", () => {
  speed = Number($("speed").value) || 2;
  speedTouched = true;
});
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
// Save a canvas as a PNG with a caption strip: details on the left, the author and the site on the right.
function savePNG(source, width, height, lines, filename) {
  const ratio = source.width / width, narrow = width < 640, strip = narrow ? 92 : 52;
  const out = document.createElement("canvas");
  out.width = Math.round(width * ratio);
  out.height = Math.round((height + strip) * ratio);
  const pen = out.getContext("2d");
  pen.scale(ratio, ratio);
  pen.fillStyle = "#0c1018";
  pen.fillRect(0, 0, width, height + strip);
  pen.drawImage(source, 0, 0, width, height);
  pen.fillStyle = "#293343";
  pen.fillRect(0, height, width, 1);
  pen.textBaseline = "middle";
  const room = narrow ? width - 28 : width * .58;
  // Shrink a line's font until it fits the space available.
  const fit = (text, weight, size, x, y, space = room) => {
    do pen.font = `${weight} ${size}px system-ui`; while (pen.measureText(text).width > space && --size > 8);
    pen.fillText(text, x, y);
  };
  pen.fillStyle = "#f4f4f0";
  fit(lines[0], 600, 13, 14, height + 17);
  pen.fillStyle = "#aeb9ca";
  fit(lines[1] || "", 400, 12, 14, height + 36);
  // Wide images put the credit on the right; narrow ones stack it underneath.
  pen.textAlign = narrow ? "left" : "right";
  const [x, y] = narrow ? [14, height + 58] : [width - 14, height + 17];
  const right = narrow ? room : width * .38;
  pen.fillStyle = "#ffcb86";
  fit(author, 600, 13, x, y, right);
  pen.fillStyle = "#aeb9ca";
  fit(narrow ? "odonoghuespace.github.io/supermoon-explorer" : "Supermoon Explorer · odonoghuespace.github.io/supermoon-explorer", 400, 12, x, y + 19, right);
  out.toBlob(blob => {
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }, "image/png");
}

new ResizeObserver(draw).observe(orbit);
selectEvent(current);
applyFilters(false);
