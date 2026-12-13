(() => {
  "use strict";

  const keyForm = document.getElementById("key-form");
  const apiKeyInput = document.getElementById("api-key");
  const playButton = document.getElementById("play-button");
  const speedSlider = document.getElementById("speed-slider");
  const speedValue = document.getElementById("speed-value");
  const notice = document.getElementById("notice");
  const mapFrame = document.querySelector(".map-frame");
  const panoramaWrap = document.querySelector(".panorama-wrap");
  const connectionLabel = document.getElementById("connection-label");
  const mapCaption = document.getElementById("map-caption");
  const positionReadout = document.getElementById("position-readout");
  const sceneLabel = document.getElementById("scene-label");
  const sceneCoordinate = document.getElementById("scene-coordinate");
  const routeDirection = document.getElementById("route-direction");
  const routeBadge = document.getElementById("route-badge");
  const headingReadout = document.getElementById("heading-readout");
  const transportLabel = document.getElementById("transport-label");
  const transportHint = document.getElementById("transport-hint");

  const NORTHEAST_HEADING = 45;
  const MAX_PANORAMA_SEARCH_METERS = 100;
  const MOVEMENT_INTERVAL = 100;
  const DEFAULT_MAP_CENTER = { lat: 59.9139, lng: 10.7522 };

  let map;
  let panorama;
  let streetViewService;
  let marker;
  let currentPanoId = null;
  let currentPosition = null;
  let currentHeading = NORTHEAST_HEADING;
  let currentPitch = 0;
  let links = [];
  let isMoving = false;
  let isChangingPano = false;
  let distanceSincePano = 0;
  let lastFrameTime = 0;
  let animationFrame = 0;
  let noticeTimeout = 0;
  let loaderScript;

  function showNotice(message) {
    notice.textContent = message;
    notice.classList.add("visible");
    window.clearTimeout(noticeTimeout);
    noticeTimeout = window.setTimeout(() => notice.classList.remove("visible"), 4600);
  }

  function setConnectionState(message, connected) {
    connectionLabel.textContent = message;
    connectionLabel.style.color = connected ? "var(--accent)" : "";
  }

  function setMapReady() {
    mapFrame.classList.add("connected");
    mapCaption.textContent = "Click anywhere to choose a starting point";
  }

  function formatCoordinate(position) {
    return `${position.lat().toFixed(5)}, ${position.lng().toFixed(5)}`;
  }

  function compassHeading(heading) {
    const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return directions[Math.round(((heading % 360) + 360) % 360 / 45) % 8];
  }

  function updateDirectionDisplay(heading) {
    const direction = compassHeading(heading);
    const arrow = heading >= 22.5 && heading < 67.5 ? "↗" : "→";
    routeDirection.innerHTML = `${direction === "NE" ? "Northeast" : direction} <span>${arrow}</span>`;
    headingReadout.innerHTML = `${direction} <span>${arrow}</span>`;
  }

  function setPosition(position) {
    currentPosition = position;
    positionReadout.textContent = formatCoordinate(position);
    sceneCoordinate.textContent = `${position.lat().toFixed(4)}°  ${position.lng().toFixed(4)}°`;
  }

  function apiError(message) {
    stopMovement();
    setConnectionState("MAP CONNECTION ERROR", false);
    showNotice(message);
  }

  function handleApiLoadError() {
    apiError("Google Maps could not authenticate this API key. Check that the Maps JavaScript API is enabled and billing is set up.");
  }

  window.gm_authFailure = handleApiLoadError;

  function loadGoogleMaps(key) {
    if (loaderScript) {
      loaderScript.remove();
      loaderScript = null;
    }

    if (window.google && window.google.maps) {
      initializeMap();
      return;
    }

    setConnectionState("CONNECTING TO GOOGLE MAPS", false);
    window.initGoogleMaps = initializeMap;
    loaderScript = document.createElement("script");
    loaderScript.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=initGoogleMaps&libraries=geometry`;
    loaderScript.async = true;
    loaderScript.onerror = () => apiError("Google Maps failed to load. Check your connection and API key, then try again.");
    document.head.appendChild(loaderScript);
  }

  function initializeMap() {
    if (!window.google || !window.google.maps) {
      apiError("Google Maps did not initialize. Check your API key and try again.");
      return;
    }

    map = new google.maps.Map(document.getElementById("map"), {
      center: DEFAULT_MAP_CENTER,
      zoom: 13,
      clickableIcons: false,
      fullscreenControl: false,
      mapTypeControl: false,
      streetViewControl: false,
      styles: [
        { elementType: "geometry", stylers: [{ color: "#222923" }] },
        { elementType: "labels.text.fill", stylers: [{ color: "#aeb9a8" }] },
        { elementType: "labels.text.stroke", stylers: [{ color: "#222923" }] },
        { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#465143" }] },
        { featureType: "poi", stylers: [{ visibility: "off" }] },
        { featureType: "road", elementType: "geometry", stylers: [{ color: "#455043" }] },
        { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#303a30" }] },
        { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#c5cebd" }] },
        { featureType: "transit", stylers: [{ visibility: "off" }] },
        { featureType: "water", elementType: "geometry", stylers: [{ color: "#263c3a" }] }
      ]
    });

    streetViewService = new google.maps.StreetViewService();
    panorama = new google.maps.StreetViewPanorama(document.getElementById("panorama"), {
      visible: false,
      addressControl: false,
      clickToGo: false,
      disableDefaultUI: true,
      linksControl: false,
      motionTracking: false,
      motionTrackingControl: false,
      panControl: false,
      zoomControl: false,
      pov: { heading: NORTHEAST_HEADING, pitch: 0 },
      zoom: 0
    });
    map.setStreetView(panorama);

    map.addListener("click", event => {
      if (event.latLng) findPanorama(event.latLng);
    });
    map.addListener("tilesloaded", setMapReady);
    setMapReady();
    setConnectionState("MAP CONNECTED · CHOOSE A LOCATION", true);
  }

  function findPanorama(location) {
    stopMovement();
    playButton.disabled = true;
    speedSlider.disabled = true;
    mapCaption.textContent = "Finding nearby Street View";
    transportLabel.textContent = "SEARCHING FOR STREET VIEW";
    transportHint.textContent = "Looking for the nearest road panorama";
    streetViewService.getPanorama({
      location,
      radius: MAX_PANORAMA_SEARCH_METERS,
      source: google.maps.StreetViewSource.OUTDOOR
    }, (data, status) => {
      if (status !== google.maps.StreetViewStatus.OK || !data || !data.location || !data.location.latLng) {
        mapCaption.textContent = "No Street View nearby";
        transportLabel.textContent = "NO COVERAGE HERE";
        transportHint.textContent = "Try another point on a nearby road";
        routeBadge.textContent = "NO COVERAGE";
        routeBadge.className = "route-badge muted";
        showNotice("No outdoor Street View panorama found within 100 meters. Try another location.");
        return;
      }

      currentPanoId = data.location.pano;
      currentPosition = data.location.latLng;
      links = data.links || [];
      linkPositions.clear();
      currentHeading = chooseInitialHeading(links);
      currentPitch = 0;
      distanceSincePano = 0;
      setPosition(currentPosition);
      if (marker) marker.setMap(null);
      marker = new google.maps.Marker({
        map,
        position: currentPosition,
        title: "Street View starting point",
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: "#c9f36a",
          fillOpacity: 1,
          strokeColor: "#17200d",
          strokeWeight: 3
        }
      });

      panorama.setPano(currentPanoId);
      panorama.setPov({ heading: currentHeading, pitch: currentPitch });
      panorama.setVisible(true);
      panoramaWrap.classList.add("loaded");
      sceneLabel.textContent = `${data.location.shortDescription || "Street View location"}`;
      mapCaption.textContent = "Street View starting point";
      map.panTo(currentPosition);
      updateDirectionDisplay(currentHeading);
      playButton.disabled = false;
      speedSlider.disabled = false;
      routeBadge.textContent = "READY";
      routeBadge.className = "route-badge";
      transportLabel.textContent = "READY WHEN YOU ARE";
      transportHint.textContent = "Set a speed, then press play";
      setConnectionState("STREET VIEW READY", true);
    });
  }

  function chooseInitialHeading(panoLinks) {
    if (!panoLinks.length) return NORTHEAST_HEADING;
    let bestLink = panoLinks[0];
    let smallestDifference = 360;
    for (const link of panoLinks) {
      const difference = Math.abs((((link.heading - NORTHEAST_HEADING) + 540) % 360) - 180);
      if (difference < smallestDifference) {
        smallestDifference = difference;
        bestLink = link;
      }
    }
    return bestLink.heading;
  }

  function chooseNextLink(panoLinks, heading) {
    let bestLink = null;
    let smallestDifference = 360;
    for (const link of panoLinks) {
      const difference = Math.abs((((link.heading - heading) + 540) % 360) - 180);
      if (difference < smallestDifference) {
        smallestDifference = difference;
        bestLink = link;
      }
    }
    return bestLink;
  }

  function updatePanoramaData(panoId) {
    streetViewService.getPanorama({ pano: panoId }, (data, status) => {
      if (status !== google.maps.StreetViewStatus.OK || !data || !data.location || !data.location.latLng) {
        isChangingPano = false;
        stopMovement();
        showNotice("The next Street View panorama could not be loaded. Movement paused.");
        return;
      }

      currentPanoId = data.location.pano;
      currentPosition = data.location.latLng;
      links = data.links || [];
      distanceSincePano = 0;
      isChangingPano = false;
      setPosition(currentPosition);
      sceneLabel.textContent = data.location.shortDescription || "Street View location";
      if (marker) marker.setPosition(currentPosition);
    });
  }

  function transitionToNextPano() {
    if (!isMoving || isChangingPano || !links.length) return;
    const reverse = Number(speedSlider.value) < 0;
    const desiredHeading = reverse ? (currentHeading + 180) % 360 : currentHeading;
    const nextLink = chooseNextLink(links, desiredHeading);
    if (!nextLink) {
      stopMovement();
      showNotice("There are no connected Street View panoramas in this direction.");
      return;
    }

    isChangingPano = true;
    const travelHeading = nextLink.heading;
    currentHeading = reverse ? (travelHeading + 180) % 360 : travelHeading;
    panorama.setPov({ heading: travelHeading, pitch: currentPitch });
    panorama.setPano(nextLink.pano);
    updateDirectionDisplay(reverse ? (currentHeading + 180) % 360 : currentHeading);
    updatePanoramaData(nextLink.pano);
  }

  function moveFrame(timestamp) {
    if (!isMoving) return;
    if (!lastFrameTime) lastFrameTime = timestamp;
    const elapsedSeconds = Math.min((timestamp - lastFrameTime) / 1000, 0.25);
    lastFrameTime = timestamp;

    if (!isChangingPano) {
      const speedMetersPerSecond = Math.abs(Number(speedSlider.value)) / 3.6;
      distanceSincePano += speedMetersPerSecond * elapsedSeconds;
      const nextLink = chooseNextLink(links, Number(speedSlider.value) < 0 ? (currentHeading + 180) % 360 : currentHeading);
      if (nextLink && currentPosition && google.maps.geometry) {
        const distanceToNext = google.maps.geometry.spherical.computeDistanceBetween(currentPosition, nextLink.pano ? nextLinkPosition(nextLink) : currentPosition);
        if (Number.isFinite(distanceToNext) && distanceToNext > 0 && distanceSincePano >= distanceToNext * 0.65) {
          transitionToNextPano();
        }
      }
    }

    animationFrame = requestAnimationFrame(moveFrame);
  }

  function nextLinkPosition(link) {
    const known = linkPositions.get(link.pano);
    if (known) return known;
    if (!streetViewService || isFetchingLink) return currentPosition;
    isFetchingLink = true;
    streetViewService.getPanorama({ pano: link.pano }, (data, status) => {
      isFetchingLink = false;
      if (status === google.maps.StreetViewStatus.OK && data && data.location && data.location.latLng) {
        linkPositions.set(link.pano, data.location.latLng);
      }
    });
    return currentPosition;
  }

  function setPlayingState(playing) {
    isMoving = playing;
    playButton.classList.toggle("is-playing", playing);
    playButton.setAttribute("aria-label", playing ? "Pause movement" : "Start moving");
    routeBadge.textContent = playing ? "IN MOTION" : "READY";
    routeBadge.className = playing ? "route-badge active" : "route-badge";
    if (playing) {
      transportLabel.textContent = "ON THE MOVE";
      transportHint.textContent = Number(speedSlider.value) === 0 ? "Set a speed to travel down the road" : "Following the connected road ahead";
    } else {
      transportLabel.textContent = currentPanoId ? "READY WHEN YOU ARE" : "READY WHEN YOU ARE";
      transportHint.textContent = currentPanoId ? "Set a speed, then press play" : "Pick a point on the map to begin";
    }
  }

  function stopMovement() {
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    lastFrameTime = 0;
    isChangingPano = false;
    setPlayingState(false);
  }

  const linkPositions = new Map();
  let isFetchingLink = false;

  function toggleMovement() {
    if (!currentPanoId) return;
    if (isMoving) {
      stopMovement();
      return;
    }

    setPlayingState(true);
    lastFrameTime = 0;
    animationFrame = requestAnimationFrame(moveFrame);
  }

  keyForm.addEventListener("submit", event => {
    event.preventDefault();
    const key = apiKeyInput.value.trim();
    if (!key) {
      apiKeyInput.focus();
      return;
    }
    loadGoogleMaps(key);
  });

  playButton.addEventListener("click", toggleMovement);
  speedSlider.addEventListener("input", () => {
    const speed = Number(speedSlider.value);
    speedValue.textContent = String(speed);
    speedValue.style.color = speed < 0 ? "#e5b469" : "var(--accent)";
    if (isMoving) {
      transportHint.textContent = speed === 0 ? "Set a speed to travel down the road" : speed < 0 ? "Reversing along the connected road" : "Following the connected road ahead";
    }
  });

  document.getElementById("fullscreen-button").addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (error) {
      showNotice("Fullscreen is unavailable in this browser.");
    }
  });

  document.addEventListener("keydown", event => {
    if (event.code === "Space" && !event.repeat && !["INPUT", "BUTTON"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      toggleMovement();
    }
  });
})();
