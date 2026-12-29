import { append, clock, el, icon } from "./workspace";

const source = (id: string) => "/api/media?id=" + encodeURIComponent(id);

// ── Posters ────────────────────────────────────────────────────────────────
// Clips have no stored thumbnail, so grab one early frame in the browser and
// share it across the library, results, calendar and palette. Two at a time.
const frames = new Map<string, Promise<string | null>>();
const queue: (() => void)[] = [];
let working = 0;
function next() {
  if (working >= 2) return;
  const run = queue.shift();
  if (!run) return;
  working++;
  run();
}

function grab(id: string) {
  return new Promise<string | null>(resolve => {
    const video = document.createElement("video");
    const finish = (url: string | null) => {
      clearTimeout(limit);
      video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      working--;
      next();
      resolve(url);
    };
    const limit = window.setTimeout(() => finish(null), 12000);
    video.muted = video.playsInline = true;
    // Header plus one seek. Clips can be gigabytes, so never buffer the rest.
    video.preload = "metadata";
    video.onerror = () => finish(null);
    video.onloadedmetadata = () => { video.currentTime = Math.min(1, (video.duration || 0) * 0.12); };
    video.onseeked = () => {
      try {
        const canvas = document.createElement("canvas");
        const width = Math.min(360, video.videoWidth);
        canvas.width = width;
        canvas.height = Math.round(width * video.videoHeight / video.videoWidth);
        canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => finish(blob && URL.createObjectURL(blob)), "image/jpeg", 0.8);
      } catch { finish(null); }
    };
    video.src = source(id);
  });
}

export function frame(id: string) {
  let pending = frames.get(id);
  if (!pending) {
    pending = new Promise<string | null>(resolve => queue.push(() => void grab(id).then(resolve)));
    frames.set(id, pending);
    next();
  }
  return pending;
}

// Only read a clip once its poster is near the viewport.
const waiting = new WeakMap<Element, () => void>();
const seen = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) {
    seen.unobserve(e.target);
    waiting.get(e.target)?.();
    waiting.delete(e.target);
  }
}, { rootMargin: "300px" });
export function onceVisible(node: Element, run: () => void) {
  waiting.set(node, run);
  seen.observe(node);
}

export function poster(id: string, width = 44) {
  const box = el("span", "poster");
  box.style.setProperty("--w", width + "px");
  box.setAttribute("aria-hidden", "true");
  append(box, icon("play", Math.max(12, Math.round(width / 3.4))));
  onceVisible(box, () => void frame(id).then(url => {
    if (!url) return;
    const image = el("img");
    image.alt = "";
    image.src = url;
    append(box, image);
  }));
  return box;
}

// ── Player ─────────────────────────────────────────────────────────────────
// Big tap target, frame-accurate scrubber and timecode in place of the browser
// controls, which cover the captions clippers need to check.
export function player(video: HTMLVideoElement) {
  const box = el("div", "player");
  video.replaceWith(box);
  video.controls = false;
  const button = (label: string, css: string) => {
    const b = el("button", css);
    b.type = "button";
    b.setAttribute("aria-label", label);
    return b;
  };
  const surface = button("Play", "player-surface");
  const badge = el("span", "player-badge");
  append(badge, icon("play", 26));
  append(surface, badge);
  const bar = el("div", "player-bar");
  const scrub = el("input", "scrub");
  scrub.type = "range";
  scrub.min = "0";
  scrub.max = "1000";
  scrub.value = "0";
  scrub.setAttribute("aria-label", "Position");
  const time = el("span", "timecode", "0:00");
  const mute = button("Mute", "player-btn");
  const full = button("Full screen", "player-btn");
  append(mute, icon("sound", 17));
  append(full, icon("expand", 16));
  append(bar, scrub, time, mute, full);
  append(box, video, surface, bar);

  let raf = 0;
  const paint = () => {
    const total = video.duration || 0;
    const at = total ? video.currentTime / total : 0;
    if (!scrub.matches(":active")) scrub.value = String(Math.round(at * 1000));
    scrub.style.setProperty("--at", String(at));
    scrub.setAttribute("aria-valuetext", clock(video.currentTime) + " of " + clock(total));
    time.textContent = clock(video.currentTime) + " / " + clock(total);
  };
  const tick = () => { paint(); raf = video.paused ? 0 : requestAnimationFrame(tick); };
  const state = () => {
    const playing = !video.paused && !video.ended;
    box.classList.toggle("playing", playing);
    surface.setAttribute("aria-label", playing ? "Pause" : "Play");
    badge.replaceChildren(icon(playing ? "pause" : "play", 26));
    if (playing && !raf) tick();
  };
  const toggle = () => { if (video.paused) void video.play().catch(() => {}); else video.pause(); };
  surface.onclick = toggle;
  mute.onclick = () => { video.muted = !video.muted; };
  full.onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => {});
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
  };
  // Keep scrubbing out of any surrounding form's edit tracking.
  scrub.addEventListener("input", e => {
    e.stopPropagation();
    if (video.duration) video.currentTime = Number(scrub.value) / 1000 * video.duration;
    paint();
  });
  for (const name of ["play", "pause", "ended"]) video.addEventListener(name, state);
  for (const name of ["timeupdate", "seeked", "durationchange"]) video.addEventListener(name, paint);
  video.addEventListener("volumechange", () => {
    mute.replaceChildren(icon(video.muted ? "mute" : "sound", 17));
    mute.setAttribute("aria-label", video.muted ? "Unmute" : "Mute");
  });
  video.addEventListener("loadedmetadata", () => {
    box.classList.remove("broken");
    if (video.videoWidth) box.style.setProperty("--ar", String(video.videoWidth / video.videoHeight));
    paint();
  });
  video.addEventListener("emptied", () => { box.classList.remove("broken"); paint(); });
  video.addEventListener("error", () => { if (video.hasAttribute("src")) box.classList.add("broken"); });
  return Object.assign(box, { toggle });
}

// ── Library card ───────────────────────────────────────────────────────────
// Move the mouse across a clip to scrub it, like an editor's bin. The switch
// plays it in place with sound and works by touch and keyboard.
export function scrubber(id: string, duration: number, card: HTMLElement) {
  const box = el("div", "bin");
  const video = el("video");
  video.preload = "none";
  video.playsInline = true;
  video.src = source(id);
  const line = el("span", "bin-line");
  const time = el("span", "timecode bin-time", clock(duration));
  const toggle = el("input", "bin-play");
  toggle.type = "checkbox";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", "Play clip");
  append(box, video, line, time, toggle);
  onceVisible(box, () => void frame(id).then(url => { if (url) video.poster = url; else video.preload = "metadata"; }));

  let target = -1;
  const seek = () => {
    if (target < 0 || video.seeking || !video.duration) return;
    const to = target * video.duration;
    target = -1;
    if (Math.abs(video.currentTime - to) > 0.03) video.currentTime = to;
  };
  video.addEventListener("seeked", seek);
  video.addEventListener("loadedmetadata", seek);
  // Listen on the card: its "open draft" layer covers the video.
  card.addEventListener("pointerenter", e => { if (e.pointerType === "mouse" && video.readyState < 1) video.preload = "auto"; });
  card.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse" || !video.paused || e.target === toggle) return;
    const { left, width, bottom } = box.getBoundingClientRect();
    if (e.clientY > bottom) return;
    target = Math.max(0, Math.min(1, (e.clientX - left) / width));
    box.classList.add("scrubbing");
    box.style.setProperty("--at", String(target));
    time.textContent = clock(target * duration) + " / " + clock(duration);
    seek();
  });
  card.addEventListener("pointerleave", () => {
    box.classList.remove("scrubbing");
    if (!video.paused) return;
    time.textContent = clock(duration);
    // Back to the poster, and stop buffering a clip nobody is watching.
    target = -1;
    if (video.preload === "auto") { video.preload = video.poster ? "none" : "metadata"; video.load(); }
  });
  toggle.onchange = () => { if (toggle.checked) void video.play().catch(() => { toggle.checked = false; }); else video.pause(); };
  video.addEventListener("play", () => {
    for (const other of document.querySelectorAll<HTMLVideoElement>(".bin video")) if (other !== video && !other.paused) other.pause();
    toggle.checked = true;
    box.classList.add("playing");
  });
  video.addEventListener("pause", () => { toggle.checked = false; box.classList.remove("playing"); time.textContent = clock(duration); });
  video.addEventListener("timeupdate", () => {
    if (video.paused) return;
    box.style.setProperty("--at", String(video.currentTime / (video.duration || 1)));
    time.textContent = clock(video.currentTime) + " / " + clock(video.duration || duration);
  });
  return box;
}
