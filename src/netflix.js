// ============================================================================
// Serifu (セリフ) — Selectable Netflix Japanese subtitles for Yomitan
//
// Runs in the page's MAIN world at document_start and:
//   1. Asks Netflix for a text (WebVTT) subtitle format in addition to the
//      image-based ones (same trick as Subadub).
//   2. Reads the subtitle track list from the playback manifest.
//   3. Switches the player to Japanese audio + Japanese CC subtitles. Netflix
//      only includes a track's download URL once its player has loaded that
//      track, so switching also makes the Japanese WebVTT URL appear.
//   4. Renders the Japanese subtitles as plain, selectable HTML text styled
//      like Netflix's own, and hides Netflix's image subtitles.
// ============================================================================

(() => {
  "use strict";
  if (window.__serifuNetflix) return;
  window.__serifuNetflix = true;

  const VTT_PROFILE = "webvtt-lssdh-ios8";
  const LANG = "ja";
  const log = (...a) => console.log("[Serifu]", ...a);
  const origFetch = window.fetch.bind(window);

  // Known Netflix profile names, used to locate the profiles array in requests
  const NETFLIX_PROFILES = [
    "heaac-2-dash", "heaac-2hq-dash",
    "playready-h264mpl30-dash", "playready-h264mpl31-dash",
    "playready-h264hpl30-dash", "playready-h264hpl31-dash",
    "vp9-profile0-L30-dash-cenc", "vp9-profile0-L31-dash-cenc",
    "dfxp-ls-sdh", "simplesdh", "nflx-cmisc", "BIF240", "BIF320",
  ];

  const trackCache = new Map(); // movieId -> Array<{ id, language, desc, isCC, url }>
  let currentMovieId = null;
  let loadedKey = null; // "movieId/trackId" of loaded cues
  let cues = [];

  const isJa = (code) => String(code || "").toLowerCase().split("-")[0] === LANG;

  // --------------------------------------------------------------------------
  // 1. Ask for WebVTT in manifest requests
  // --------------------------------------------------------------------------
  function findProfilesArray(obj, visited = new WeakSet()) {
    if (!obj || typeof obj !== "object" || visited.has(obj)) return null;
    visited.add(obj);
    for (const key in obj) {
      const value = obj[key];
      if (Array.isArray(value) &&
          (key === "profiles" || value.some((v) => NETFLIX_PROFILES.includes(v)))) {
        return value;
      }
      if (value && typeof value === "object") {
        const found = findProfilesArray(value, visited);
        if (found) return found;
      }
    }
    return null;
  }

  const origStringify = JSON.stringify;
  JSON.stringify = function (value, ...rest) {
    try {
      const profiles = findProfilesArray(value);
      if (profiles && !profiles.includes(VTT_PROFILE)) profiles.unshift(VTT_PROFILE);
    } catch {}
    return origStringify.call(this, value, ...rest);
  };

  // --------------------------------------------------------------------------
  // 2. Read subtitle tracks from manifest responses
  // --------------------------------------------------------------------------
  const origParse = JSON.parse;
  JSON.parse = function (...args) {
    const value = origParse.apply(this, args);
    try {
      const r = value && value.result;
      if (r && r.movieId && Array.isArray(r.textTracks)) onManifest(r);
    } catch (e) {
      log("Manifest handling failed", e);
    }
    return value;
  };

  function onManifest(r) {
    const movieId = String(r.movieId);
    const previous = trackCache.get(movieId) || [];
    const tracks = [];
    for (const t of r.textTracks) {
      if (t.isForcedNarrative || t.isNoneTrack) continue;
      const dl = t.downloadables && t.downloadables[VTT_PROFILE];
      let url = dl?.urls?.[0]?.url || null;
      // Netflix only includes URLs for some tracks per response; keep earlier ones
      if (!url) url = previous.find((p) => p.id === t.id)?.url || null;
      tracks.push({
        id: t.id,
        language: t.language,
        desc: t.languageDescription,
        isCC: t.rawTrackType === "closedcaptions",
        url,
      });
    }
    trackCache.set(movieId, tracks);
    const ja = tracks.filter((t) => isJa(t.language));
    log(
      `Manifest for ${movieId}: Japanese tracks:`,
      ja.length ? ja.map((t) => `${t.desc}${t.isCC ? " [CC]" : ""}${t.url ? " (url)" : ""}`) : "none"
    );
    if (movieId === currentMovieId) maybeLoadSubs();
  }

  // Japanese CC preferred, then regular Japanese subtitles
  function desiredTrack() {
    const tracks = trackCache.get(currentMovieId) || [];
    const ja = tracks.filter((t) => isJa(t.language));
    return ja.find((t) => t.isCC) || ja[0] || null;
  }

  async function maybeLoadSubs() {
    const track = desiredTrack();
    if (!track || !track.url) return;
    const key = `${currentMovieId}/${track.id}`;
    if (loadedKey === key) return;
    loadedKey = key;
    try {
      const res = await origFetch(track.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (`${currentMovieId}/${track.id}` !== key) return;
      cues = parseVtt(text);
      lastCueKey = null;
      document.documentElement.classList.toggle("serifu-active", cues.length > 0);
      log(`Loaded ${cues.length} cues from ${track.desc}${track.isCC ? " [CC]" : ""}`);
    } catch (e) {
      loadedKey = null;
      log("Failed to download Japanese subtitles", e);
    }
  }

  // --------------------------------------------------------------------------
  // WebVTT parsing
  // --------------------------------------------------------------------------
  function parseTime(s) {
    return s.split(":").reduce((acc, v) => acc * 60 + parseFloat(v), 0);
  }

  function placeOf(settings) {
    if (settings.vertical) return settings.vertical === "lr" ? "left" : "right";
    const line = parseFloat(settings.line);
    if (!isNaN(line) && String(settings.line).includes("%") && line < 50) return "top";
    return "bottom";
  }

  function parseVtt(text) {
    const out = [];
    const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split("\n");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) continue;
      const m = lines[i].match(/([\d:.]+)\s+-->\s+([\d:.]+)(.*)$/);
      if (!m) continue;
      const settings = {};
      for (const kv of m[3].trim().split(/\s+/)) {
        const j = kv.indexOf(":");
        if (j > 0) settings[kv.slice(0, j)] = kv.slice(j + 1);
      }
      const body = lines.slice(i + 1).join("\n").trim();
      if (!body) continue;
      out.push({
        start: parseTime(m[1]),
        end: parseTime(m[2]),
        text: body,
        place: placeOf(settings),
      });
    }
    out.sort((a, b) => a.start - b.start);
    return out;
  }

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", lrm: "", rlm: "" };
  function decodeEntities(s) {
    return s
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        try {
          if (e[0] === "#") {
            const hex = e[1].toLowerCase() === "x";
            return String.fromCodePoint(parseInt(e.slice(hex ? 2 : 1), hex ? 16 : 10));
          }
        } catch {
          return m;
        }
        return ENTITIES[e.toLowerCase()] ?? m;
      })
      .replace(/[\u200e\u200f\u202a-\u202e]/g, "");
  }

  // Build DOM from cue text without innerHTML (keeps only safe formatting tags)
  const ALLOWED_TAGS = new Set(["i", "b", "u", "ruby", "rt"]);
  function appendCueText(parent, text) {
    const stack = [parent];
    let inRp = 0;
    const tokens = text.replace(/\n/g, "<br>").split(/(<[^>]*>)/);
    for (const tok of tokens) {
      if (!tok) continue;
      if (tok[0] === "<") {
        const m = tok.match(/^<(\/?)([a-z0-9]+)/i);
        if (!m) continue;
        const closing = m[1] === "/";
        const tag = m[2].toLowerCase();
        if (tag === "br") {
          stack[stack.length - 1].appendChild(document.createElement("br"));
        } else if (tag === "rp") {
          inRp = Math.max(0, inRp + (closing ? -1 : 1));
        } else if (ALLOWED_TAGS.has(tag)) {
          if (closing) {
            for (let k = stack.length - 1; k > 0; k--) {
              if (stack[k].tagName.toLowerCase() === tag) {
                stack.length = k;
                break;
              }
            }
          } else {
            const el = document.createElement(tag);
            stack[stack.length - 1].appendChild(el);
            stack.push(el);
          }
        }
      } else if (!inRp) {
        stack[stack.length - 1].appendChild(document.createTextNode(decodeEntities(tok)));
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. Force Japanese audio + subtitles via Netflix's player API
  // --------------------------------------------------------------------------
  let tracksDoneFor = null;
  let trackAttempts = 0;

  function getPlayer() {
    try {
      const vp = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
      const ids = vp?.getAllPlayerSessionIds?.() || [];
      const sid = ids.find((s) => String(s).startsWith("watch")) || ids[0];
      return sid ? vp.getVideoPlayerBySessionId(sid) : null;
    } catch {
      return null;
    }
  }

  function selectJapaneseTracks() {
    if (!currentMovieId || tracksDoneFor === currentMovieId) return;
    const p = getPlayer();
    if (!p) return;
    if (++trackAttempts > 40) {
      tracksDoneFor = currentMovieId;
      log("Gave up switching tracks");
      return;
    }
    try {
      let done = true;

      // Audio: Japanese, not audio description
      const audioList = p.getAudioTrackList?.() || [];
      if (!audioList.length) done = false;
      const jaAudio = audioList.find(
        (t) => isJa(t.bcp47) && !/description|解説|ガイド/i.test(t.displayName || "")
      );
      if (jaAudio && p.getAudioTrack?.()?.trackId !== jaAudio.trackId) {
        p.setAudioTrack(jaAudio);
        done = false;
      }

      // Subtitles: the track we want from the manifest (Japanese CC first)
      const textList = p.getTextTrackList?.() || [];
      if (!textList.length) done = false;
      const want = desiredTrack();
      let jaText = want && textList.find((t) => t.trackId === want.id);
      if (!jaText) {
        const ja = textList.filter((t) => isJa(t.bcp47) && !t.isNoneTrack && !t.isForced);
        jaText = ja.find((t) => /\bCC\b/i.test(t.displayName || "")) || ja[0];
      }
      if (jaText && p.getTextTrack?.()?.trackId !== jaText.trackId) {
        p.setTextTrack(jaText);
        done = false;
      }
      if (!want) done = false; // keep going until the manifest has arrived

      if (done) {
        tracksDoneFor = currentMovieId;
        log("Japanese audio + subtitle tracks selected");
      }
    } catch (e) {
      log("Track switching error", e);
    }
  }

  // --------------------------------------------------------------------------
  // Current title detection (same approach as Subadub)
  // --------------------------------------------------------------------------
  function detectMovieId() {
    if (!location.pathname.startsWith("/watch")) return null;
    const el = document.querySelector("[data-videoid]");
    if (el?.dataset.videoid) return String(el.dataset.videoid);
    const m = location.pathname.match(/\/watch\/(\d+)/);
    return m ? m[1] : null;
  }

  function poll() {
    const id = detectMovieId();
    if (id !== currentMovieId) {
      currentMovieId = id;
      loadedKey = null;
      cues = [];
      lastCueKey = null;
      tracksDoneFor = null;
      trackAttempts = 0;
      document.documentElement.classList.remove("serifu-active");
      if (id) log(`Watching ${id}`);
    }
    if (!currentMovieId) return;
    selectJapaneseTracks();
    maybeLoadSubs();
  }

  setInterval(poll, 500);

  // --------------------------------------------------------------------------
  // 4. Overlay rendering
  // --------------------------------------------------------------------------
  let overlay = null;
  const zones = {};
  let lastCueKey = null;
  let lastRectKey = "";
  let video = null;

  function ensureOverlay() {
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "serifu-overlay";
      for (const place of ["bottom", "top", "right", "left"]) {
        const z = document.createElement("div");
        z.className = "serifu-zone";
        z.dataset.place = place;
        overlay.appendChild(z);
        zones[place] = z;
      }
      // Keep clicks/selection on subtitles from pausing or toggling the player
      for (const ev of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart"]) {
        overlay.addEventListener(ev, (e) => e.stopPropagation());
      }
    }
    const host = document.fullscreenElement || document.body;
    if (host && overlay.parentNode !== host) host.appendChild(overlay);
  }

  function hideOverlay() {
    if (overlay && overlay.style.display !== "none") overlay.style.display = "none";
  }

  function positionOverlay() {
    const r = video.getBoundingClientRect();
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const s = Math.min(r.width / vw, r.height / vh);
    const w = vw * s;
    const h = vh * s;
    const x = r.left + (r.width - w) / 2;
    const y = r.top + (r.height - h) / 2;
    const key = `${x | 0},${y | 0},${w | 0},${h | 0}`;
    if (key === lastRectKey) return;
    lastRectKey = key;
    Object.assign(overlay.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    overlay.style.setProperty("--serifu-h", `${h}px`);
  }

  function renderCues(active) {
    for (const z of Object.values(zones)) z.textContent = "";
    for (const c of active) {
      const el = document.createElement("div");
      el.className = "serifu-cue";
      el.lang = "ja";
      appendCueText(el, c.text);
      zones[c.place].appendChild(el);
    }
  }

  function frame() {
    requestAnimationFrame(frame);
    if (!currentMovieId || !cues.length) return hideOverlay();

    if (!video || !video.isConnected) video = document.querySelector("video");
    if (!video) return hideOverlay();

    ensureOverlay();
    if (overlay.style.display === "none") overlay.style.display = "";
    positionOverlay();

    const t = video.currentTime;
    const active = [];
    let key = "";
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (c.start > t) break;
      if (t < c.end) {
        active.push(c);
        key += i + ",";
      }
    }
    // Only touch the DOM when the visible lines change, so Yomitan stays stable
    if (key !== lastCueKey) {
      lastCueKey = key;
      renderCues(active);
    }
  }

  requestAnimationFrame(frame);
  log("Loaded");
})();
