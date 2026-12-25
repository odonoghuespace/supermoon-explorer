"use strict";

// Loads the default 1900–2100 catalogue, or AD 1–3000 when the address ends in ?range=all,
// then the app. Classic scripts keep the page working when opened straight from disk.
(() => {
  const version = "11";
  const advanced = new URLSearchParams(location.search).get("range") === "all";
  window.SUPERMOON_ADVANCED = advanced;
  const files = [advanced ? "data/events-1-3000.js" : "data/events-1900-2100.js", "app.js", "comparison.js", "sizes.js"];
  function next() {
    const file = files.shift();
    if (!file) {
      document.body.classList.remove("loading");
      return;
    }
    const script = document.createElement("script");
    script.src = `${file}?v=${version}`;
    script.onload = next;
    script.onerror = () => {
      document.getElementById("load-status").textContent = "The data could not be loaded. Please reload the page.";
    };
    document.head.append(script);
  }
  document.addEventListener("DOMContentLoaded", () => {
    if (advanced) document.getElementById("load-status").textContent = "Loading 3,000 years of full moons…";
    next();
  });
})();
