"use strict";

// "Size in the sky": two full moons side by side at their true relative apparent size.
(() => {
  const canvas = $("size-canvas"), pen = canvas.getContext("2d");
  const left = $("size-a"), right = $("size-b");
  const pinKey = "supermoon-explorer-pins";
  const mean = list => list.reduce((sum, event) => sum + event.distance, 0) / list.length;
  const supers = events.filter(event => event.isSuper), micros = events.filter(event => event.isMicro);
  const averages = {
    all: mean(events),
    super: supers.length ? mean(supers) : NaN,
    micro: micros.length ? mean(micros) : NaN,
  };
  const describe = event => `${typeName[typeOfEvent(event)]} · ${dateOnly.format(event.date)}`;

  // Each choice resolves to a distance, a title and a detail line.
  function resolve(value) {
    if (value === "selected") return {distance: current.distance, title: `Selected: ${typeName[typeOfEvent(current)].toLowerCase()}`, detail: dateOnly.format(current.date), event: current};
    if (value.startsWith("avg-")) {
      const kind = value.slice(4);
      const title = {all: "Average full Moon", super: "Average supermoon", micro: "Average micromoon"}[kind];
      const count = {all: events.length, super: supers.length, micro: micros.length}[kind];
      return {distance: averages[kind], title, detail: `Mean of ${km.format(count)} in ${rangeText}`};
    }
    if (value === "closest") return {distance: ranked[0].distance, title: "Closest full Moon", detail: describe(ranked[0]), event: ranked[0]};
    if (value === "farthest") return {distance: farthest[0].distance, title: "Farthest full Moon", detail: describe(farthest[0]), event: farthest[0]};
    const event = byEpoch.get(Number(value.slice(4)));
    return event ? {distance: event.distance, title: `Pinned: ${typeName[typeOfEvent(event)].toLowerCase()}`, detail: dateOnly.format(event.date), event} : resolve("avg-all");
  }

  function fillOptions() {
    let pins = [];
    try {
      const saved = JSON.parse(localStorage.getItem(pinKey) ?? "[]");
      if (Array.isArray(saved)) pins = saved.map(epoch => byEpoch.get(epoch)).filter(Boolean).sort((a, b) => a.epoch - b.epoch);
    } catch {
      // Pins are optional.
    }
    const options = [
      ["selected", `Selected event (${dateOnly.format(current.date)})`],
      ["avg-all", "Average full Moon"],
      ["avg-super", "Average supermoon"],
      ["avg-micro", "Average micromoon"],
      ["closest", `Closest full Moon (${dateOnly.format(ranked[0].date)})`],
      ["farthest", `Farthest full Moon (${dateOnly.format(farthest[0].date)})`],
      ...pins.map(event => [`pin-${event.epoch}`, `Pinned: ${describe(event)}`]),
    ];
    for (const select of [left, right]) {
      const value = select.value;
      select.replaceChildren(...options.map(([key, text]) => {
        const option = document.createElement("option");
        option.value = key;
        option.textContent = text;
        return option;
      }));
      select.value = options.some(([key]) => key === value) ? value : select === left ? "selected" : "avg-all";
    }
  }

  function render() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = pixelRatio();
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, w, h);
    const a = resolve(left.value), b = resolve(right.value);
    // The average full Moon sets the drawing scale; every disc keeps its true size relative to it.
    const base = Math.min(w * .13, (h - 92) * .5);
    const radiusOf = item => base * averages.all / item.distance;
    const cy = (h - 64) / 2 + 4;
    const spots = [[w * .2, a, "#ffcb86"], [w * .8, b, "#9cc9ff"]];
    for (const [x, item, color] of spots) {
      const r = radiusOf(item);
      globe(pen, "moon", x, cy, r);
      circle(pen, x, cy, r + .7);
      pen.strokeStyle = color;
      pen.lineWidth = 1.5;
      pen.stroke();
      pen.textAlign = "center";
      pen.fillStyle = color;
      pen.font = `600 ${w < 520 ? 12 : 14}px system-ui`;
      pen.fillText(item.title, x, h - 50);
      pen.fillStyle = "#aeb9ca";
      pen.font = `${w < 520 ? 11 : 12.5}px system-ui`;
      pen.fillText(item.detail, x, h - 32);
      pen.fillText(`${km.format(item.distance)} km · ${angleDiameter(item.distance).toFixed(1)}′`, x, h - 14);
    }
    // Middle: the two outlines on top of each other, so small differences are easy to see.
    const mx = w / 2;
    for (const [, item, color] of spots) {
      circle(pen, mx, cy, radiusOf(item));
      pen.strokeStyle = color;
      pen.lineWidth = 2;
      pen.stroke();
    }
    pen.lineWidth = 1;
    pen.fillStyle = "#aeb9ca";
    pen.font = `${w < 520 ? 11 : 12.5}px system-ui`;
    if (w >= 560) pen.fillText("Outlines overlaid", mx, h - 32);
    const wider = b.distance / a.distance - 1, brighter = (b.distance / a.distance) ** 2 - 1;
    const sameSize = Math.abs(wider) < .0005;
    $("size-summary").textContent = sameSize ? "These two look the same size."
      : `${a.title} looks ${Math.abs(wider * 100).toFixed(1)}% ${wider > 0 ? "wider" : "narrower"} and about ${Math.abs(brighter * 100).toFixed(0)}% ${brighter > 0 ? "brighter" : "dimmer"} than ${b.title.charAt(0).toLowerCase() + b.title.slice(1)}.`;
    signature(pen, w, h, true);
    canvas.setAttribute("aria-label", `${a.title}, ${km.format(a.distance)} km, beside ${b.title}, ${km.format(b.distance)} km, drawn at true relative size.`);
  }

  $("save-sizes").addEventListener("click", () => {
    const a = resolve(left.value), b = resolve(right.value);
    exportRatio = 3;
    render();
    savePNG(canvas, canvas.clientWidth, canvas.clientHeight, [
      `${a.title} (${km.format(a.distance)} km) beside ${b.title.charAt(0).toLowerCase() + b.title.slice(1)} (${km.format(b.distance)} km)`,
      $("size-summary").textContent,
    ], "supermoon-explorer-size-comparison.png");
    exportRatio = 0;
    render();
  });
  left.addEventListener("change", render);
  right.addEventListener("change", render);
  window.addEventListener("lunar-event-change", () => { fillOptions(); render(); });
  window.addEventListener("lunar-pins-change", () => { fillOptions(); render(); });
  images.moon.addEventListener("load", render);
  new ResizeObserver(render).observe(canvas);
  fillOptions();
  left.value = "selected";
  right.value = "avg-all";
  render();
})();
