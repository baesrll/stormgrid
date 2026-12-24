const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const getJSON = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res.json();
};

/* Map and radar loop */
const map = L.map("map").setView([37.5, -96], 4);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18, attribution: "© OpenStreetMap contributors",
}).addTo(map);

const layers = { warnings: L.layerGroup(), reports: L.layerGroup(), cameras: L.layerGroup() };
Object.values(layers).forEach((l) => l.addTo(map));

// Frames run oldest (50 min ago) to newest.
const AGES = [50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0];
const RADAR = "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913";
let frames = [];
let current = AGES.length - 1;
let timer = null;

function loadRadar() {
  frames.forEach((f) => f.remove());
  const bust = Math.floor(Date.now() / 300000);
  frames = AGES.map((age) => {
    const suffix = age ? `-m${String(age).padStart(2, "0")}m` : "";
    return L.tileLayer(`${RADAR}${suffix}/{z}/{x}/{y}.png?t=${bust}`, {
      opacity: 0, zIndex: 5, maxNativeZoom: 10, maxZoom: 18, attribution: "Radar: IEM / NOAA",
    }).addTo(map);
  });
  show(current);
}

function show(i) {
  current = i;
  frames.forEach((f, n) => f.setOpacity(n === i ? $("#opacity").value / 100 : 0));
  $("#time").value = i;
  $("#stamp").textContent = AGES[i] ? `${AGES[i]} min ago` : "Latest";
}

function play(on) {
  clearInterval(timer);
  timer = on ? setInterval(() => show((current + 1) % AGES.length), 600) : null;
  $("#play").textContent = on ? "Pause" : "Play";
}

$("#play").onclick = () => play(!timer);
$("#time").oninput = (e) => { play(false); show(+e.target.value); };
$("#opacity").oninput = () => show(current);
$("#locate").onclick = () => map.locate({ setView: true, maxZoom: 8 });
document.querySelectorAll("[data-layer]").forEach((box) => {
  box.onchange = () => layers[box.dataset.layer][box.checked ? "addTo" : "removeFrom"](map);
});

/* National Weather Service alerts */
const COLORS = {
  "Tornado Warning": "#ff1f3d", "Severe Thunderstorm Warning": "#ffb020",
  "Flash Flood Warning": "#22c55e", "Blizzard Warning": "#ff5ad1",
  "Winter Storm Warning": "#c77dff",
};
const RANK = Object.keys(COLORS);
const rank = (event) => (RANK.indexOf(event) + 1 || RANK.length + 1);

async function loadAlerts() {
  try {
    const data = await getJSON("https://api.weather.gov/alerts/active?status=actual&message_type=alert,update");
    const warnings = data.features
      .filter((f) => f.properties.event.endsWith("Warning"))
      .sort((a, b) => rank(a.properties.event) - rank(b.properties.event));

    layers.warnings.clearLayers();
    const cards = warnings.map((f) => {
      const p = f.properties;
      const color = COLORS[p.event] || "#60a5fa";
      let shape = null;
      // Zone-based alerts carry no polygon, so they appear in the list only.
      if (f.geometry) {
        shape = L.geoJSON(f, { style: { color, weight: 2, fillOpacity: 0.12 } })
          .bindPopup(el("div", {}, el("b", { textContent: p.event }), el("br"), p.areaDesc))
          .addTo(layers.warnings);
      }
      const card = el("li", { className: "card" },
        el("h4", { textContent: p.event }),
        el("p", { textContent: p.areaDesc }),
        el("p", { textContent: `Until ${new Date(p.ends || p.expires).toLocaleString()}` }));
      card.style.borderColor = color;
      if (shape) card.append(el("button", { textContent: "Show on radar", onclick: () => {
        map.fitBounds(shape.getBounds(), { maxZoom: 9 });
        $("#radar").scrollIntoView();
      } }));
      return card;
    });
    $("#alertList").replaceChildren(...cards.slice(0, 60));

    const count = (name) => warnings.filter((f) => f.properties.event === name).length;
    const tornado = count("Tornado Warning");
    $("#now").textContent = `Right now: ${tornado} tornado, ${count("Severe Thunderstorm Warning")} severe thunderstorm, ${count("Flash Flood Warning")} flash flood warnings (${warnings.length} warnings in total)`;
    $("#now").classList.toggle("hot", tornado > 0);
  } catch (err) {
    console.error(err);
    $("#now").textContent = "Warnings are unavailable right now. Check weather.gov.";
    $("#now").classList.remove("hot");
  }
}

/* Local storm reports */
async function loadReports() {
  try {
    const data = await getJSON("https://mesonet.agron.iastate.edu/geojson/lsr.geojson?hours=12");
    layers.reports.clearLayers();
    data.features.forEach((f) => {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      L.circleMarker([lat, lon], { radius: 4, color: "#fff", weight: 1, fillColor: "#7c3aed", fillOpacity: 0.9 })
        .bindPopup(el("div", {}, el("b", { textContent: `${p.typetext} ${p.magnitude || ""}` }),
          el("br"), `${p.city}, ${p.st || p.state}`, el("br"), p.remark || ""))
        .addTo(layers.reports);
    });
  } catch (err) { console.error(err); }
}

/* Traffic cameras */
let cameras = [];
let shown = 24;

let player = null;

function playStream(video, url, status) {
  const offline = () => { status.textContent = "This camera's stream is offline right now."; };
  video.addEventListener("playing", () => { status.textContent = "Live"; });
  video.addEventListener("error", offline);
  if (url.endsWith(".m3u8") && window.Hls?.isSupported()) {
    player = new Hls();
    let recovered = false;
    player.on(Hls.Events.ERROR, (event, data) => {
      if (!data.fatal) return;
      // A decoding or buffer fault often clears after one reset.
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
        recovered = true;
        player.recoverMediaError();
      } else offline();
    });
    player.loadSource(url);
    player.attachMedia(video);
  } else {
    // MP4 clips everywhere, and HLS on browsers that play it themselves.
    video.src = url;
  }
}

function stopStream() {
  player?.destroy();
  player = null;
  $("#viewer .body").replaceChildren();
}

function openCamera(cam) {
  const view = $("#viewer");
  stopStream();
  view.querySelector("h3").textContent = cam.name;
  const body = view.querySelector(".body");
  if (/\.(m3u8|mp4)$/.test(cam.video || "")) {
    const video = el("video", { controls: true, muted: true, autoplay: true, playsInline: true, loop: cam.video.endsWith(".mp4") });
    if (cam.image) video.poster = cam.image;
    const status = el("p", { textContent: "Connecting…" });
    body.append(video, status);
    playStream(video, cam.video, status);
  } else {
    body.append(el("img", { src: cam.image, alt: cam.name }));
  }
  view.showModal();
}
$("#viewer").onclose = stopStream;

function matching() {
  const q = $("#camSearch").value.trim().toLowerCase();
  const source = $("#camState").value;
  const bounds = $("#camNear").checked ? map.getBounds() : null;
  const videoOnly = $("#camVideo").checked;
  return cameras.filter((c) =>
    (!videoOnly || c.video) &&
    (!source || c.source === source) &&
    (!q || c.name.toLowerCase().includes(q)) &&
    (!bounds || bounds.contains([c.lat, c.lon])));
}

function renderCameras() {
  const list = matching();
  $("#camList").replaceChildren(...list.slice(0, shown).map((c) =>
    el("li", { className: "card" },
      c.image
        ? el("img", { src: c.image, loading: "lazy", alt: c.name, onclick: () => openCamera(c) })
        : el("button", { textContent: "Watch live video", onclick: () => openCamera(c) }),
      el("h4", { textContent: c.name }),
      el("p", { textContent: c.source }),
      c.image && c.video ? el("button", { textContent: "Watch live video", onclick: () => openCamera(c) }) : "")));
  $("#camMore").hidden = list.length <= shown;
}

// Only cameras inside the view are drawn, so thousands of them stay fast.
function drawCameraPins() {
  layers.cameras.clearLayers();
  if (map.getZoom() < 8) return;
  const bounds = map.getBounds();
  cameras.filter((c) => bounds.contains([c.lat, c.lon])).slice(0, 500).forEach((c) => {
    L.circleMarker([c.lat, c.lon], { radius: 5, color: "#000", weight: 1, fillColor: "#38bdf8", fillOpacity: 1 })
      .bindTooltip(el("span", { textContent: c.name }))
      .on("click", () => openCamera(c))
      .addTo(layers.cameras);
  });
}

// Feeds load a few at a time and appear as they arrive.
async function loadCameras() {
  let queue;
  try {
    queue = await getJSON("api/feeds");
  } catch (err) {
    console.error(err);
    $("#camStatus").textContent = "Cameras could not load. Please try again later.";
    return;
  }
  const total = queue.length;
  const failed = new Set();
  const sources = new Set();
  let done = 0;

  const report = () => {
    $("#camStatus").textContent = `${cameras.length.toLocaleString()} cameras from ${sources.size} ${sources.size === 1 ? "area" : "areas"}. Zoom into the map to see them as dots.` +
      (done < total ? " Still loading…" : "") +
      (failed.size ? ` Some feeds are unavailable: ${[...failed].join(", ")}.` : "");
  };

  async function worker() {
    for (let feed; (feed = queue.shift()); ) {
      try {
        const list = await getJSON(`api/cameras/${feed.id}`).catch(() => getJSON(`api/cameras/${feed.id}`));
        cameras = cameras.concat(list);
        if (list.length && !sources.has(feed.source)) {
          sources.add(feed.source);
          $("#camState").append(el("option", { value: feed.source, textContent: feed.source }));
        }
      } catch (err) {
        console.error(err);
        failed.add(feed.source);
      }
      done++;
      report();
      renderCameras();
      drawCameraPins();
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
}

const refilter = () => { shown = 24; renderCameras(); };
$("#camSearch").oninput = refilter;
$("#camState").onchange = refilter;
$("#camNear").onchange = refilter;
$("#camVideo").onchange = refilter;
$("#camMore").onclick = () => { shown += 24; renderCameras(); };
map.on("moveend", () => { drawCameraPins(); if ($("#camNear").checked) refilter(); });

/* Storm chasers */
$("#chaserList").replaceChildren(...window.CHASERS.map((c) =>
  el("li", { className: "card" },
    el("iframe", { src: `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(c.id)}`, title: c.name, loading: "lazy", allowFullscreen: true }),
    el("h4", { textContent: c.name }),
    el("p", {}, el("a", { href: `https://www.youtube.com/channel/${c.id}`, target: "_blank", rel: "noopener", textContent: "Channel on YouTube" })))));

loadRadar();
play(true);
loadAlerts();
loadReports();
loadCameras();
setInterval(loadRadar, 300000);
setInterval(loadAlerts, 60000);
setInterval(loadReports, 300000);
