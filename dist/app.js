"use strict";

const $ = id => document.getElementById(id);
const day = 86400000, minute = 60000, tau = 2 * Math.PI, radians = Math.PI / 180;
const km = new Intl.NumberFormat("en-GB", {maximumFractionDigits: 0});
const dateOnly = new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric", timeZone: "UTC"});
const clockTime = new Intl.DateTimeFormat("en-GB", {hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC"});
const angleDiameter = distance => 2 * Math.asin(1737.4 / distance) / radians * 60;
const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
const sameInstant = (a, b) => Math.abs(a - b) <= 0.5 / 1440;

const events = window.SUPERMOON_EVENTS.map(([epoch, distance, periOffset, perigee, apoOffset, apogee, periAngle, track]) => {
  const date = new Date(epoch * minute);
  return {
    epoch, date, year: date.getUTCFullYear(), distance, perigee, apogee,
    periDay: periOffset / 1440, apoDay: apoOffset / 1440, periAngle, track,
    isSuper: distance <= perigee + 0.1 * (apogee - perigee),
  };
});
const ranked = events.slice().sort((a, b) => a.distance - b.distance || a.epoch - b.epoch);
ranked.forEach((event, index) => { event.rank = index + 1; });
const byEpoch = new Map(events.map(event => [event.epoch, event]));
const yearPicker = $("year"), list = $("ranking-list"), slider = $("timeline");
for (let year = 2000; year <= 2100; year++) yearPicker.add(new Option(String(year), String(year)));

let current = ranked[0], time = 0, playing = false, lastFrame = 0, frameId = 0;
let superOnly = true, filtered = [], shown = 12;
const pageSize = 12;
const orbit = $("orbit"), phase = $("phase");
const ctx = orbit.getContext("2d"), face = phase.getContext("2d");
const images = {};
for (const name of ["earth", "moon", "sun"]) {
  images[name] = new Image();
  images[name].addEventListener("load", draw);
  images[name].src = `assets/${name}.webp`;
}

function offsetLabel(event) {
  const minutes = Math.round(Math.abs(event.periDay) * 1440);
  if (!minutes) return "At perigee";
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes / 60) % 24, mins = minutes % 60;
  const duration = [days && `${days}d`, hours && `${hours}h`, (mins || !days && !hours) && `${mins}m`].filter(Boolean).join(" ");
  return `${duration} ${event.periDay > 0 ? "before" : "after"}`;
}

function selectEvent(event) {
  setPlaying(false);
  current = event;
  $("event-kind").textContent = event.isSuper ? "Supermoon" : "Full Moon";
  $("event-title").textContent = dateOnly.format(event.date);
  $("rank-badge").textContent = `Rank #${event.rank}`;
  $("rank-badge").title = "Rank among all full moons from 2000 through 2100";
  $("full-distance").textContent = `${km.format(event.distance)} km`;
  $("perigee-offset").textContent = offsetLabel(event);
  $("diameter").textContent = `${angleDiameter(event.distance).toFixed(2)} arcmin`;
  $("perigee-marker").style.left = `${(event.periDay + 15) * 100 / 30}%`;
  for (const button of list.querySelectorAll("button[data-epoch]")) {
    if (Number(button.dataset.epoch) === event.epoch) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  setTime(0);
}

function makeRow(event) {
  const row = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.epoch = event.epoch;
  if (current.epoch === event.epoch) button.setAttribute("aria-current", "true");
  for (const [className, content] of [
    ["row-rank", `#${event.rank}`],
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
  $("ranking-count").textContent = `${showing} of ${filtered.length} ${superOnly ? "supermoons" : "full moons"}`;
  $("more").hidden = showing >= filtered.length;
}

function applyFilters(chooseFirst) {
  const year = Number(yearPicker.value);
  const inYear = event => !year || event.year === year;
  filtered = ranked.filter(event => inYear(event) && (!superOnly || event.isSuper));
  if (!filtered.length && superOnly) {
    superOnly = false;
    filtered = ranked.filter(inYear);
  }
  $("super-only").setAttribute("aria-pressed", String(superOnly));
  $("show-all").setAttribute("aria-pressed", String(!superOnly));
  const currentIndex = filtered.indexOf(current);
  shown = chooseFirst || currentIndex < pageSize ? pageSize : currentIndex + 1;
  if (chooseFirst || currentIndex < 0) selectEvent(filtered[0]);
  renderRanking();
  list.scrollTop = 0;
  if (!chooseFirst && currentIndex >= pageSize) list.querySelector("[aria-current=true]")?.scrollIntoView({block: "nearest"});
}

function interpolate(track, offset, field, angular) {
  const index = Math.min(29, Math.floor(offset + 15));
  const fraction = offset + 15 - index;
  const a = track[index * 3 + field], b = track[(index + 1) * 3 + field];
  if (angular) return (a / 100 + fraction * wrap((b - a) / 100)) * radians;
  const before = track[Math.max(0, index - 1) * 3 + field];
  const after = track[Math.min(30, index + 2) * 3 + field];
  const slopeA = index === 0 ? b - a : (b - before) / 2;
  const slopeB = index === 29 ? b - a : (after - a) / 2;
  return a + fraction * (slopeA + fraction * (3 * (b - a) - 2 * slopeA - slopeB + fraction * (2 * (a - b) + slopeA + slopeB)));
}

function motion() {
  const atFull = sameInstant(time, 0), atPerigee = sameInstant(time, current.periDay), atApogee = sameInstant(time, current.apoDay);
  const direction = atFull ? 0 : atPerigee ? current.periAngle * radians : interpolate(current.track, time, 0, true);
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

  const earth = [width * .57, height * .51];
  const a = Math.min(width * .237, (height * .5 - 25) / 1.56), e = .56;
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

  const label = (text, x, y, color) => {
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
  };
  label("Sun", sun[0], sun[1] + sunRadius + 17, "#ffd095");
  const nearbyMoon = Math.abs(moon[0] - earth[0]) < 64 && Math.abs(moon[1] - earth[1]) < 30;
  const earthLabelY = nearbyMoon ? Math.max(earth[1] + earthRadius + 15, moon[1] + moonRadius + 29) : earth[1] + earthRadius + 15;
  label("Earth", earth[0], earthLabelY, "#c9d9ef");
  label("Perigee", perigee[0], perigee[1] - 23, "#ffcb86");
  label("Apogee", apogee[0], apogee[1] - 16, "#b6c8e4");
  label(sameInstant(time, 0) ? "Full Moon" : "Moon", moon[0], moon[1] + moonRadius + 13, "#eef0f2");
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
  const label = `${dateOnly.format(moment)} · ${clockTime.format(moment)} UTC`;
  $("sim-time").textContent = label;
  slider.setAttribute("aria-valuetext", label);
  $("jump-full").classList.toggle("active", sameInstant(time, 0));
  $("jump-perigee").classList.toggle("active", sameInstant(time, current.periDay));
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
  if (!playing) return;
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

$("play").addEventListener("click", () => setPlaying(!playing));
$("jump-full").addEventListener("click", () => jump(0));
$("jump-perigee").addEventListener("click", () => jump(current.periDay));
slider.addEventListener("input", () => jump(Number(slider.value)));
yearPicker.addEventListener("change", () => applyFilters(true));
$("super-only").addEventListener("click", () => { superOnly = true; applyFilters(false); });
$("show-all").addEventListener("click", () => { superOnly = false; applyFilters(false); });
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
new ResizeObserver(draw).observe(orbit);
selectEvent(current);
applyFilters(false);
