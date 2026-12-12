const STORAGE_KEYS = {
  room: "tracker_room_id",
  device: "tracker_device_name",
  firebaseUrl: "tracker_firebase_url",
  theme: "tracker_theme"
};

// Walay API key nga gikinahanglan; ang "dark" layer naggamit og CSS filter sa #map
const TILES = {
  street: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri"
  },
  dark: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri"
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri"
  }
};

const DEVICE_COLORS = ["#38bdf8", "#22c55e", "#f59e0b", "#a855f7", "#ef4444"];

// DOM references matching IDs and classes in index.html
const els = {
  body: document.body,
  mapEl: document.getElementById("map"),
  themeToggle: document.getElementById("theme-toggle"),
  openSync: document.getElementById("open-sync"),
  syncModal: document.getElementById("sync-modal"),
  firebaseUrlInput: document.getElementById("firebase-url"),
  saveSync: document.getElementById("save-sync"),
  modeSender: document.getElementById("mode-sender"),
  modeViewer: document.getElementById("mode-viewer"),
  roomId: document.getElementById("room-id"),
  deviceName: document.getElementById("device-name"),
  senderControls: document.getElementById("sender-controls"),
  viewerControls: document.getElementById("viewer-controls"),
  startGps: document.getElementById("start-gps"),
  stopGps: document.getElementById("stop-gps"),
  startDemo: document.getElementById("start-demo"),
  useMyGps: document.getElementById("use-my-gps"),
  clearTrail: document.getElementById("clear-trail"),
  statusText: document.getElementById("status-text"),
  locationText: document.getElementById("location-text"),
  coordsText: document.getElementById("coords-text"),
  accuracyText: document.getElementById("accuracy-text"),
  batteryText: document.getElementById("battery-text"),
  layerButtons: document.querySelectorAll(".layer-btn")
};

// Leaflet map setup with balanced zoom-out limit & no world wrapping
const WORLD_BOUNDS = L.latLngBounds(
  L.latLng(-85, -180),
  L.latLng(85, 180)
);

const map = L.map("map", {
  minZoom: 3,
  maxZoom: 19,
  maxBounds: WORLD_BOUNDS,
  maxBoundsViscosity: 1.0
}).setView([10.3157, 123.8854], 15);

let activeTileLayer = L.tileLayer(TILES.street.url, {
  attribution: TILES.street.attribution,
  maxNativeZoom: 17,
  maxZoom: 19,
  noWrap: true
}).addTo(map);

const deviceMarkers = {};
const trailCoords = [];
const breadcrumbLine = L.polyline(trailCoords, { color: "#38bdf8", weight: 3 }).addTo(map);

let watchId = null;
let demoTimer = null;
let pollTimer = null;
let lastGeocodeTime = 0;
let lastGeocodeCoords = null;

function setStatus(msg) {
  els.statusText.textContent = msg;
}

function getSafeDeviceId() {
  const raw = (els.deviceName?.value || "My-Phone-1").trim();
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_") || "My-Phone-1";
}

function getColorForDevice(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  return DEVICE_COLORS[Math.abs(hash) % DEVICE_COLORS.length];
}

function getRoomEndpoint(allDevices = false) {
  const base = localStorage.getItem(STORAGE_KEYS.firebaseUrl)?.replace(/\/+$/, "");
  const room = encodeURIComponent(els.roomId.value.trim() || "my-personal-room");
  if (!base) return null;

  return allDevices
    ? `${base}/sessions/${room}/devices.json`
    : `${base}/sessions/${room}/devices/${encodeURIComponent(getSafeDeviceId())}.json`;
}

async function publishPoint(point) {
  const roomKey = els.roomId.value.trim() || "my-personal-room";
  const deviceId = getSafeDeviceId();
  const payload = {
    ...point,
    deviceName: els.deviceName?.value.trim() || deviceId
  };

  const localRoomKey = `room_devices_${roomKey}`;
  const existing = JSON.parse(localStorage.getItem(localRoomKey) || "{}");
  existing[deviceId] = payload;
  localStorage.setItem(localRoomKey, JSON.stringify(existing));

  const endpoint = getRoomEndpoint(false);
  if (!endpoint) return;

  try {
    await fetch(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    setStatus(`Sync error: ${err.message}`);
  }
}

async function updatePlaceName(lat, lng, targetMarker = null) {
  if (!els.locationText) return;

  const now = Date.now();
  if (lastGeocodeCoords) {
    const moved = map.distance([lat, lng], lastGeocodeCoords);
    if (moved < 25 && now - lastGeocodeTime < 4000) return;
  }

  lastGeocodeTime = now;
  lastGeocodeCoords = [lat, lng];
  els.locationText.textContent = "Gipangita ang lugar...";

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      headers: { "Accept-Language": "en" }
    });

    if (!res.ok) throw new Error("Geocode failed");
    const data = await res.json();
    const addr = data.address || {};

    const establishment =
      data.name ||
      addr.amenity ||
      addr.shop ||
      addr.building ||
      addr.mall ||
      addr.office ||
      addr.tourism ||
      addr.leisure ||
      "";

    const street = addr.road || addr.pedestrian || addr.suburb || "";
    const area = addr.neighbourhood || addr.quarter || addr.village || "";
    const city = addr.city || addr.town || addr.municipality || "";

    const parts = [establishment, street, area, city].filter(Boolean);
    const fullLabel = parts.length > 0 ? parts.join(", ") : data.display_name || "Walay ngalan sa mapa";

    els.locationText.textContent = fullLabel;

    if (targetMarker) {
      targetMarker.bindPopup(
        `<strong>${establishment || "Pinned Location"}</strong><br>${fullLabel}`
      );
    }
  } catch {
    els.locationText.textContent = "Dili makuha ang ngalan sa lugar";
  }
}

function focusDevice(deviceId, targetZoom = 17) {
  const entry = deviceMarkers[deviceId];
  if (!entry || !entry.pin) return;

  const latLng = entry.pin.getLatLng();
  const nextZoom = Math.min(Math.max(map.getZoom(), targetZoom), 18);
  map.setView(latLng, nextZoom, { animate: true });
  entry.pin.openPopup();
}

function renderDevicePin(deviceId, point, pan = false, updateTrail = false) {
  const latLng = [point.lat, point.lng];
  const color = getColorForDevice(deviceId);
  const label = point.deviceName || deviceId;

  if (!deviceMarkers[deviceId]) {
    const pin = L.circleMarker(latLng, {
      radius: 9,
      color: "#ffffff",
      weight: 2,
      fillColor: color,
      fillOpacity: 0.95
    }).addTo(map);

    const ring = L.circle(latLng, {
      radius: point.accuracy || 10,
      color,
      weight: 1,
      fillOpacity: 0.12
    }).addTo(map);

    pin.on("click", () => {
      focusDevice(deviceId, 17);
    });

    deviceMarkers[deviceId] = { pin, ring };
  } else {
    deviceMarkers[deviceId].pin.setLatLng(latLng);
    deviceMarkers[deviceId].ring.setLatLng(latLng).setRadius(point.accuracy || 10);
  }

  if (updateTrail) {
    trailCoords.push(latLng);
    breadcrumbLine.setLatLngs(trailCoords);
  }

  const timeStr = new Date(point.updatedAt || Date.now()).toLocaleTimeString();
  deviceMarkers[deviceId].pin.bindPopup(
    `<strong>${label}</strong><br>${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}<br><small>Updated: ${timeStr}</small>`
  );

  if (pan) {
    map.setView(latLng, Math.max(map.getZoom(), 15));
  }

  return deviceMarkers[deviceId].pin;
}

function renderPoint(point, pan = true) {
  const deviceId = getSafeDeviceId();
  const pin = renderDevicePin(
    deviceId,
    {
      ...point,
      deviceName: els.deviceName?.value.trim() || deviceId
    },
    pan,
    true
  );

  els.coordsText.textContent = `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
  els.accuracyText.textContent = `${Math.round(point.accuracy || 0)} m`;
  updatePlaceName(point.lat, point.lng, pin);
}

function stopLoops() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  if (demoTimer !== null) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  els.startGps.disabled = false;
  els.stopGps.disabled = true;
}

function startSenderGps() {
  if (!navigator.geolocation) {
    setStatus("Geolocation not supported.");
    return;
  }
  stopLoops();
  els.startGps.disabled = true;
  els.stopGps.disabled = false;
  setStatus("Requesting GPS permission...");

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const point = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        updatedAt: Date.now()
      };
      setStatus(`Sharing live GPS (${getSafeDeviceId()})`);
      renderPoint(point);
      publishPoint(point);
    },
    (err) => {
      setStatus(`GPS error: ${err.message}`);
      stopLoops();
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

function startDemoLoop() {
  stopLoops();
  let step = 0;
  setStatus("Running live demo trail");

  demoTimer = setInterval(() => {
    step += 0.15;
    const point = {
      lat: 10.3157 + Math.sin(step) * 0.002,
      lng: 123.8854 + Math.cos(step) * 0.002,
      accuracy: 8,
      updatedAt: Date.now()
    };
    renderPoint(point);
  }, 1200);
}

function startViewerPolling() {
  stopLoops();
  const roomKey = els.roomId.value.trim() || "my-personal-room";
  const endpoint = getRoomEndpoint(true);
  const localRoomKey = `room_devices_${roomKey}`;

  const renderAll = (devicesObj, shouldPan = false) => {
    const entries = Object.entries(devicesObj || {});
    if (entries.length === 0) return;

    let lastPin = null;
    entries.forEach(([id, pt], idx) => {
      if (pt && typeof pt.lat === "number" && typeof pt.lng === "number") {
        lastPin = renderDevicePin(id, pt, shouldPan && idx === 0, false);
      }
    });

    const latest = entries[entries.length - 1][1];
    els.coordsText.textContent = `${latest.lat.toFixed(6)}, ${latest.lng.toFixed(6)} (${entries.length} device/s)`;
    els.accuracyText.textContent = `${Math.round(latest.accuracy || 0)} m`;
    updatePlaceName(latest.lat, latest.lng, lastPin);
  };

  const cached = JSON.parse(localStorage.getItem(localRoomKey) || "{}");
  renderAll(cached, true);

  if (!endpoint) {
    setStatus(`Viewing ${Object.keys(cached).length} local device(s)`);
    return;
  }

  setStatus("Polling imong mga devices...");
  pollTimer = setInterval(async () => {
    try {
      const res = await fetch(endpoint);
      if (!res.ok) return;
      const data = await res.json();
      if (data) {
        renderAll(data, false);
        setStatus(`Synced ${Object.keys(data).length} device(s) • ${new Date().toLocaleTimeString()}`);
      }
    } catch (err) {
      setStatus(`Poll error: ${err.message}`);
    }
  }, 2500);
}

async function initBattery() {
  if (!("getBattery" in navigator)) {
    els.batteryText.textContent = "Unavailable";
    return;
  }
  try {
    const battery = await navigator.getBattery();
    const update = () => {
      els.batteryText.textContent = `${Math.round(battery.level * 100)}%`;
    };
    update();
    battery.addEventListener("levelchange", update);
  } catch {
    els.batteryText.textContent = "Unavailable";
  }
}

// Event wiring linking UI controls to behaviors
els.themeToggle.addEventListener("click", () => {
  els.body.classList.toggle("theme-light");
  const isLight = els.body.classList.contains("theme-light");
  localStorage.setItem(STORAGE_KEYS.theme, isLight ? "light" : "dark");
});

els.modeSender.addEventListener("click", () => {
  stopLoops();
  els.modeSender.classList.add("active");
  els.modeViewer.classList.remove("active");
  els.senderControls.classList.remove("hidden");
  els.viewerControls.classList.add("hidden");
  setStatus("Sender mode ready");
});

els.modeViewer.addEventListener("click", () => {
  els.modeViewer.classList.add("active");
  els.modeSender.classList.remove("active");
  els.viewerControls.classList.remove("hidden");
  els.senderControls.classList.add("hidden");

  const roomKey = els.roomId.value.trim() || "my-personal-room";
  const localRoomKey = `room_devices_${roomKey}`;
  const cached = JSON.parse(localStorage.getItem(localRoomKey) || "{}");
  const deviceIds = Object.keys(cached);

  if (deviceIds.length > 0) {
    const preferredId = getSafeDeviceId();
    const targetId = deviceMarkers[preferredId] ? preferredId : deviceIds[deviceIds.length - 1];
    const pt = cached[targetId];
    if (pt && typeof pt.lat === "number" && typeof pt.lng === "number") {
      renderDevicePin(targetId, pt, false, false);
      focusDevice(targetId, 17);
    }
  } else {
    // Kung wala pay saved device point, mo-zoom in gihapon dayon sa mapa
    const currentCenter = map.getCenter();
    map.setView(currentCenter, 17, { animate: true });

    // Mo-try og kuha sa current GPS kung mo-allow ang browser
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const point = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          updatedAt: Date.now()
        };
        renderPoint(point, false);
        const devId = getSafeDeviceId();
        focusDevice(devId, 17);
      },
      () => {
        // Kung ma-block ang GPS, magpabilin sa zoom 17
      },
      { enableHighAccuracy: true, timeout: 5000 }
    );
  }

  startViewerPolling();
});

els.roomId.addEventListener("change", () => {
  localStorage.setItem(STORAGE_KEYS.room, els.roomId.value.trim());
  if (!els.viewerControls.classList.contains("hidden")) {
    startViewerPolling();
  }
});

if (els.deviceName) {
  els.deviceName.addEventListener("change", () => {
    localStorage.setItem(STORAGE_KEYS.device, els.deviceName.value.trim());
  });
}

els.startGps.addEventListener("click", startSenderGps);
els.stopGps.addEventListener("click", () => {
  stopLoops();
  setStatus("Stopped sharing");
});
els.startDemo.addEventListener("click", startDemoLoop);
els.useMyGps.addEventListener("click", () => {
  stopLoops();
  navigator.geolocation?.getCurrentPosition(
    (pos) => {
      renderPoint({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        updatedAt: Date.now()
      });
      setStatus("Centered on your current GPS");
    },
    (err) => setStatus(`GPS error: ${err.message}`),
    { enableHighAccuracy: true }
  );
});

els.clearTrail.addEventListener("click", () => {
  trailCoords.length = 0;
  breadcrumbLine.setLatLngs([]);
});

els.layerButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    els.layerButtons.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const layerKey = btn.dataset.layer;
    const cfg = TILES[layerKey];
    if (!cfg) return;

    map.removeLayer(activeTileLayer);
    activeTileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxNativeZoom: 17,
      maxZoom: 19,
      noWrap: true
    }).addTo(map);

    els.mapEl?.classList.toggle("map-dark-tiles", layerKey === "dark");
  });
});

els.openSync.addEventListener("click", () => {
  els.firebaseUrlInput.value = localStorage.getItem(STORAGE_KEYS.firebaseUrl) || "";
  els.syncModal.showModal();
});

els.saveSync.addEventListener("click", () => {
  localStorage.setItem(STORAGE_KEYS.firebaseUrl, els.firebaseUrlInput.value.trim());
  if (!els.viewerControls.classList.contains("hidden")) {
    startViewerPolling();
  }
});

// Restore saved preferences on load
if (localStorage.getItem(STORAGE_KEYS.theme) === "light") {
  els.body.classList.add("theme-light");
}
const savedRoom = localStorage.getItem(STORAGE_KEYS.room);
if (savedRoom) {
  els.roomId.value = savedRoom;
}
const savedDevice = localStorage.getItem(STORAGE_KEYS.device);
if (savedDevice && els.deviceName) {
  els.deviceName.value = savedDevice;
}
initBattery();