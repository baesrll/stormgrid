// Every public camera feed. Each entry is loaded by its own request,
// which keeps each Worker invocation small.
async function getJSON(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "StormGrid" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Some feeds start with a byte order mark.
  return JSON.parse((await res.text()).replace(/^\uFEFF/, ""));
}

const cam = (name, lat, lon, image, extra = {}) => ({ name, lat: Number(lat), lon: Number(lon), image, ...extra });

async function arcgis(base, fields, offset = 0) {
  const query = new URLSearchParams({
    where: "1=1", outFields: fields, outSR: "4326", f: "json",
    orderByFields: fields.split(",")[0], resultOffset: offset, resultRecordCount: 1000,
  });
  const data = await getJSON(`${base}/query?${query}`);
  if (data.error) throw new Error(data.error.message);
  return data.features;
}

async function caltrans(district) {
  const nn = String(district).padStart(2, "0");
  const data = await getJSON(`https://cwwp2.dot.ca.gov/data/d${district}/cctv/cctvStatusD${nn}.json`);
  return data.data
    .filter(({ cctv }) => cctv.inService === "true")
    .map(({ cctv }) => cam(`${cctv.location.locationName}, ${cctv.location.county}`,
      cctv.location.latitude, cctv.location.longitude, cctv.imageData.static.currentImageURL,
      { video: cctv.imageData.streamingVideoURL || null }));
}

async function newYorkCity() {
  const data = await getJSON("https://webcams.nyctmc.org/api/cameras");
  return data.filter((c) => c.isOnline === "true")
    .map((c) => cam(`${c.name}, ${c.area}`, c.latitude, c.longitude, c.imageUrl));
}

async function newYorkState(env) {
  const data = await getJSON(`https://511ny.org/api/getcameras?key=${encodeURIComponent(env.NY511_KEY)}&format=json`);
  return data.filter((c) => !c.Disabled && !c.Blocked && c.Url)
    .map((c) => cam(c.Name, c.Latitude, c.Longitude, c.Url, { video: c.VideoUrl || null }));
}

async function london() {
  const data = await getJSON("https://api.tfl.gov.uk/Place/Type/JamCam");
  return data.map((place) => {
    const p = Object.fromEntries(place.additionalProperties.map((a) => [a.key, a.value]));
    return p.available === "true" ? cam(place.commonName, place.lat, place.lon, p.imageUrl, { video: p.videoUrl || null }) : null;
  }).filter(Boolean);
}

async function britishColumbia() {
  const data = await getJSON("https://www.drivebc.ca/api/webcams/");
  return data.filter((c) => c.is_on && c.should_appear)
    .map((c) => cam(c.name, c.location.coordinates[1], c.location.coordinates[0],
      new URL(c.links.imageDisplay, "https://www.drivebc.ca").href));
}

async function oregon() {
  const data = await getJSON("https://tripcheck.com/Scripts/map/data/cctvinventory.js");
  return data.features.map(({ attributes: a }) =>
    cam(a.title, a.latitude, a.longitude, `https://tripcheck.com/RoadCams/cams/${encodeURIComponent(a.filename)}`));
}

async function washington() {
  const rows = await arcgis(
    "https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoCamerasWeather/FeatureServer/0",
    "OBJECTID,CameraTitle,ImageURL");
  return rows.map((f) => cam(f.attributes.CameraTitle, f.geometry.y, f.geometry.x, f.attributes.ImageURL));
}

async function iowa(offset) {
  const rows = await arcgis(
    "https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Traffic_Cameras_View/FeatureServer/0",
    "FID,Desc_,ImageURL,VideoURL,latitude,longitude", offset);
  return rows.map(({ attributes: a }) => cam(a.Desc_, a.latitude, a.longitude, a.ImageURL, { video: a.VideoURL || null }));
}

async function illinois(offset) {
  const rows = await arcgis(
    "https://services2.arcgis.com/aIrBD8yn1TDTEXoz/arcgis/rest/services/TrafficCamerasTM_Public/FeatureServer/0",
    "OBJECTID,CameraLocation,CameraDirection,SnapShot,TooOld", offset);
  return rows.filter((f) => f.attributes.TooOld !== "true").map(({ attributes: a, geometry: g }) =>
    cam(a.CameraDirection === "NONE" ? a.CameraLocation : `${a.CameraLocation} (${a.CameraDirection})`, g.y, g.x, a.SnapShot));
}

// Maryland has no still pictures, only streams.
async function maryland() {
  const data = await getJSON("https://chartexp1.sha.maryland.gov/CHARTExportClientService/getCameraMapDataJSON.do");
  return data.data.filter((c) => c.opStatus === "OK" && c.commMode === "ONLINE")
    .map((c) => cam(c.description, c.lat, c.lon, null, { video: `https://${c.cctvIp}/rtplive/${c.id}/playlist.m3u8` }));
}

async function delaware() {
  const data = await getJSON("https://tmc.deldot.gov/json/videocamera.json");
  return data.videoCameras.filter((c) => c.enabled && c.urls.m3u8s)
    .map((c) => cam(c.title, c.lat, c.lon, null, { video: c.urls.m3u8s }));
}

export function feeds(env) {
  const list = [];
  const add = (id, source, load) => list.push({ id, source, load });
  for (let d = 1; d <= 12; d++) add(`ca-${d}`, "California", () => caltrans(d));
  add("nyc", "New York City", newYorkCity);
  if (env.NY511_KEY) add("ny", "New York State", () => newYorkState(env));
  add("or", "Oregon", oregon);
  add("wa", "Washington", washington);
  for (const n of [0, 1]) add(`ia-${n}`, "Iowa", () => iowa(n * 1000));
  for (const n of [0, 1, 2, 3]) add(`il-${n}`, "Illinois", () => illinois(n * 1000));
  add("md", "Maryland", maryland);
  add("de", "Delaware", delaware);
  add("bc", "British Columbia", britishColumbia);
  add("london", "London", london);
  return list;
}
