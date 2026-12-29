import type { Job, Workspace } from "../lib/contracts";
import { getPlatform, PLATFORMS } from "../lib/platforms";
import type { IconName } from "./icons";
import { ago, append, action, all, api, byId, bytes, calm, el, hint, icon, network, report, timestamp, toast, when } from "./workspace";
import { showScreen } from "./navigation";
import { poster, scrubber } from "./player";
import { ask } from "./ask";

type Tone = "ok" | "go" | "warn" | "bad" | "idle";
const statuses: Record<Job["status"], [label: string, tone: Tone, icon: IconName]> = {
  scheduled: ["Scheduled", "go", "clock"], queued: ["Queued", "go", "layers"], processing: ["Processing", "go", "refresh"],
  waiting_for_quota: ["Waiting for quota", "warn", "clock"], needs_reconnect: ["Needs reconnect", "warn", "link"],
  awaiting_creator_action: ["Awaiting creator action", "warn", "inbox"],
  published: ["Published", "ok", "check"], failed: ["Failed", "bad", "alert"], cancelled: ["Cancelled", "idle", "cancel"],
};
// Four honest buckets for summaries. Every one keeps its own icon and word.
const buckets: [label: string, tone: Tone, icon: IconName][] = [
  ["Published", "ok", "check"], ["In progress", "go", "clock"], ["Needs you", "warn", "inbox"], ["Failed", "bad", "alert"], ["Cancelled", "idle", "cancel"],
];
const tally = (jobs: Job[]) => buckets.map(([label, tone, mark]) => ({label, tone, mark, count: jobs.filter(j => statuses[j.status][1] === tone).length}));

function status(job: Job) {
  const [label, tone, mark] = statuses[job.status];
  const node = el("strong", `status t-${tone}` + (job.status === "processing" ? " spin" : ""));
  append(node, icon(mark, 14), label);
  return node;
}

function bar(jobs: Job[]) {
  const node = el("span", "tally-bar");
  node.setAttribute("aria-hidden", "true");
  for (const {tone, count} of tally(jobs)) if (count) {
    const part = el("i", "t-" + tone);
    part.style.flexGrow = String(count);
    append(node, part);
  }
  return node;
}

const filter = byId<HTMLSelectElement>("job-filter");
filter.add(new Option("All statuses", ""));
for (const [key, [label]] of Object.entries(statuses)) filter.add(new Option(label, key));

const dayLabel = new Intl.DateTimeFormat(undefined, {weekday:"long", month:"long", day:"numeric"});
const weekday = new Intl.DateTimeFormat(undefined, {weekday:"short"});
const monthDay = new Intl.DateTimeFormat(undefined, {month:"short", day:"numeric"});
const timeLabel = new Intl.DateTimeFormat(undefined, {timeStyle:"short"});
export const viewingJobs = () => !byId("jobs-view").hidden;
let tabChanged: () => void = () => {};
export function onLibraryChange(draw: () => void) { tabChanged = draw; }

export function libraryView(jobs: boolean) {
  if (jobs === viewingJobs()) return;
  if (jobs) for (const video of all<HTMLVideoElement>("#clips video")) {
    if (!video.paused) video.pause();
  }
  for (const b of all("[data-view]")) {
    const active = b.dataset.view === (jobs ? "jobs" : "clips");
    b.setAttribute("aria-pressed", String(active));
    b.classList.toggle("active", active);
  }
  byId("clips-view").hidden = jobs;
  byId("jobs-view").hidden = !jobs;
  tabChanged();
}
for (const b of all("[data-view]")) b.onclick = () => libraryView(b.dataset.view === "jobs");

// Keep video elements alive across searches and list pagination. Each draft
// identifies an immutable object, so only the editable title may change.
const cards = new Map<string, HTMLElement>();
export function drawLibrary(data: Workspace, open: (id: string) => void) {
  const search = byId<HTMLInputElement>("library-search");
  const clips = byId("clips");
  const ids = new Set(data.drafts.map(d => d.id));
  for (const [id, card] of cards) {
    if (!ids.has(id)) {
      card.querySelector("video")?.pause();
      card.remove();
      cards.delete(id);
    }
  }
  const rows = data.drafts.map((d, index) => {
    let card = cards.get(d.id);
    if (!card) {
      card = el("article", d.media.width > d.media.height ? "clip wide" : "clip");
      card.style.setProperty("--i", String(index % 12));
      const info = el("div", "clip-info");
      const link = action("", () => open(d.id), "clip-open");
      append(link, el("strong"), el("span", "sr-only", " · Open draft"));
      const meta = el("p", "hint", `${ago(d.createdAt)} · ${bytes(d.bytes)}`);
      meta.title = `${d.media.width}×${d.media.height} · ${timestamp(d.createdAt)}`;
      append(info, link, meta, el("p", "clip-posts"));
      append(card, scrubber(d.id, d.media.duration, card), info);
      cards.set(d.id, card);
    }
    card.querySelector("strong")!.textContent = d.content.title || d.name;
    const posts = card.querySelector(".clip-posts")!;
    posts.replaceChildren();
    for (const job of data.jobs.filter(j => j.draftId === d.id).slice(0, 6)) {
      const [label, tone] = statuses[job.status];
      const pip = el("span", "pip t-" + tone);
      append(pip, network(job.provider, 18));
      pip.title = `${job.handle} · ${label}`;
      append(pip, el("span", "sr-only", `${getPlatform(job.provider)!.label} ${label}. `));
      append(posts, pip);
    }
    if (clips.children[index] !== card) clips.insertBefore(card, clips.children[index] || null);
    return {card, text: ((d.content.title || "") + " " + d.name).toLowerCase()};
  });
  clips.querySelector(":scope > p")?.remove();
  const none = el("p", "cast-empty wall-none", "No matching clips.");
  append(clips, none);
  const filterClips = () => {
    const query = search.value.trim().toLowerCase();
    let any = false;
    for (const {card, text} of rows) {
      const hidden = !text.includes(query);
      if (hidden && !card.hidden) card.querySelector("video")?.pause();
      if (hidden !== card.hidden) card.hidden = hidden;
      if (!hidden) any = true;
    }
    none.hidden = any || !rows.length;
  };
  byId("empty-library").hidden = !!rows.length;
  search.closest<HTMLElement>(".search-box")!.hidden = !rows.length;
  byId("more-clips").hidden = !data.before;
  search.oninput = filterClips;
  filterClips();
}

async function updateJob(job: Job, verb: "retry" | "cancel" | "defer", refresh: () => Promise<void>, data: Workspace) {
  const copy = {
    retry: { title: "Retry this post?", yes: "Retry post", body: "This sends the post you originally approved." },
    defer: { title: "Wait for the quota reset?", yes: "Defer post", body: "This allows posting after YouTube’s next quota reset." },
    cancel: { title: "Cancel this post?", yes: "Cancel post", body: "The pending post won’t go out. Your clip stays in the library." },
  }[verb];
  const price = job.provider === "x" && verb === "retry" ? " Automated X post · " + data.xCost : "";
  const yes = await ask({ title: copy.title, yes: copy.yes, no: verb === "cancel" ? "Keep it" : "Never mind", danger: verb === "cancel",
    body: `${job.title}, for ${job.handle} on ${getPlatform(job.provider)!.label}. ${copy.body}${price}` });
  if (!yes) return;
  await api("job", {id: job.id, action: verb});
  toast("Request accepted. Checking the current status…");
  await refresh();
}

// ── Results, grouped by clip so one drop reads as one thing ────────────────
const previous = new Map<string, Job["status"]>();
const thumbs = new Map<string, HTMLElement>();
const thumb = (id: string) => {
  let node = thumbs.get(id);
  if (!node) thumbs.set(id, node = poster(id, 46));
  return node;
};

export function drawResults(data: Workspace, refresh: () => Promise<void>) {
  const renderJobs = () => {
    const results = byId("results");
    const fragment = document.createDocumentFragment();
    const groups = new Map<string, Job[]>();
    for (const job of data.jobs) {
      if (filter.value && filter.value !== job.status) continue;
      const list = groups.get(job.draftId);
      if (list) list.push(job);
      else groups.set(job.draftId, [job]);
    }
    for (const [draft, jobs] of groups) {
      const group = el("section", "drop");
      const head = el("header", "drop-head");
      const info = el("div", "drop-info");
      const counts = el("p", "drop-counts");
      for (const {label, tone, mark, count} of tally(jobs)) if (count) {
        const part = el("span", "t-" + tone);
        append(part, icon(mark, 14), `${count} ${label.toLowerCase()}`);
        append(counts, part);
      }
      append(info, el("h3", "", jobs[0]!.title), counts, bar(jobs));
      append(head, thumb(draft), info);
      append(group, head);
      for (const job of jobs) append(group, row(job));
      append(fragment, group);
    }
    if (!groups.size) append(fragment, el("p", "cast-empty", filter.value ? "No matching results loaded." : "Your post results will appear here."));
    results.replaceChildren(fragment);
    for (const job of data.jobs) previous.set(job.id, job.status);
  };

  function row(job: Job) {
    const row = el("article", "job");
    row.id = "job-" + job.id;
    if (previous.has(job.id) && previous.get(job.id) !== job.status) row.classList.add("changed");
    const who = el("div", "who");
    const info = el("div", "who-text");
    const due = el("p", "hint");
    append(due, job.status === "published" ? "Requested " : job.scheduledAt > Date.now() ? "Goes out " : "Requested ", when(job.scheduledAt), " · updated ", when(job.updatedAt));
    append(info, el("strong", "", job.handle), due);
    append(who, network(job.provider, 32), info);
    append(row, who, status(job));

    const detail = el("div", "job-detail");
    if (job.message) append(detail, el("p", "", job.message));
    if (job.status === "awaiting_creator_action") append(detail, el("p", "", "Open the TikTok inbox notification and finish editing in TikTok."));
    if (job.providerId) append(detail, el("p", "job-id", "Provider ID · " + job.providerId));
    if (detail.childElementCount) append(row, detail);

    const controls = el("div", "job-actions");
    const btn = (label: string, verb: "retry" | "cancel" | "defer") =>
      action(label, () => void updateJob(job, verb, refresh, data).catch(report), verb === "cancel" ? "btn btn-text" : "chip");
    if (job.url?.startsWith("https://")) {
      const link = el("a", "chip", "Open post");
      link.href = job.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      append(link, icon("external", 14));
      append(controls, link);
    }
    if (job.status === "needs_reconnect") append(controls, action("Reconnect", () => showScreen("accounts")));
    if (!data.previewOnly && job.retryable) append(controls, btn("Retry this post", "retry"));
    if (!data.previewOnly && job.status === "waiting_for_quota" && job.message?.startsWith("Choose")) append(controls, btn("Defer until reset", "defer"));
    if (["scheduled","queued","waiting_for_quota","needs_reconnect"].includes(job.status)) append(controls, btn("Cancel", "cancel"));
    if (controls.childElementCount) append(row, controls);
    return row;
  }
  filter.oninput = renderJobs;
  renderJobs();
}

function openJob(job: Job) {
  filter.value = "";
  filter.dispatchEvent(new Event("input"));
  libraryView(true);
  showScreen("library");
  const target = byId("job-" + job.id);
  target.scrollIntoView({block:"center"});
  target.classList.add("changed");
}

// ── Analytics. Totals come from the server. Breakdowns only describe the
// results already loaded, and say so. ──────────────────────────────────────
function count(node: HTMLElement, value: number) {
  if (calm() || value < 2) { node.textContent = value.toLocaleString(); return; }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 650);
    node.textContent = Math.round(value * (1 - (1 - t) ** 4)).toLocaleString();
    if (t < 1 && node.isConnected) requestAnimationFrame(step);
  };
  node.textContent = "0";
  requestAnimationFrame(step);
}

export function drawStats(data: Workspace) {
  const {usage, quota, jobs} = data;
  const stats = byId("stats");
  stats.replaceChildren();

  const hero = el("div", "score");
  const big = el("div", "score-main");
  const total = el("p", "score-number");
  count(total, usage.published);
  append(big, total, el("p", "score-label", usage.published === 1 ? "post published" : "posts published"),
    hint("Only posts confirmed by the network count."));
  const side = el("dl", "score-side");
  for (const [label, value, note] of [
    ["Pending", String(usage.pending), "Scheduled, queued or waiting on something"],
    ["Clips", String(usage.drafts), "Private drafts in your library"],
    ["Storage", bytes(usage.bytes), "Across all clips"],
    ["YouTube uploads left", String(quota.remaining), "Shared quota, resets " + ago(quota.reset)],
  ] as const) {
    const cell = el("div");
    append(cell, el("dt", "", label), el("dd", "", value), hint(note));
    append(side, cell);
  }
  append(hero, big, side);
  append(stats, hero);

  const panel = el("div", "panel by-network");
  const head = el("div", "row");
  append(head, el("h2", "h", "Where recent posts stand"), action("View results", () => { libraryView(true); showScreen("library"); }, "btn btn-text"));
  append(panel, head);
  if (!jobs.length) append(panel, hint("Publish or schedule a clip and each network’s results will show up here."));
  else {
    append(panel, hint(`From the ${jobs.length} most recent ${jobs.length === 1 ? "result" : "results"} loaded.`));
    const present = tally(jobs).filter(t => t.count);
    const legend = el("div", "legend");
    for (const {label, tone, mark} of present) {
      const key = el("span", "t-" + tone);
      append(key, el("i"), icon(mark, 14), label);
      append(legend, key);
    }
    append(panel, legend);
    const rows = PLATFORMS.map(p => ({p, list: jobs.filter(j => j.provider === p.key)})).filter(r => r.list.length);
    const most = Math.max(...rows.map(r => r.list.length));
    const chart = el("div", "chart");
    for (const {p, list} of rows) {
      const line = el("div", "chart-row");
      const track = el("div", "chart-track");
      track.style.setProperty("--share", String(list.length / most));
      for (const {label, tone, count} of tally(list)) if (count) {
        const part = el("span", "t-" + tone);
        part.style.flexGrow = String(count);
        part.tabIndex = 0;
        part.setAttribute("role", "img");
        part.setAttribute("aria-label", `${p.label}: ${count} ${label.toLowerCase()}`);
        part.dataset.tip = `${count} ${label.toLowerCase()}`;
        append(track, part);
      }
      const label = el("span", "chart-label");
      append(label, network(p.key, 24), p.label);
      append(line, label, track, el("span", "chart-value", String(list.length)));
      append(chart, line);
    }
    append(panel, chart);
  }
  append(stats, panel);
}

// ── Calendar: a week board plus a strip of days to jump around ─────────────
const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const shift = (ms: number, days: number) => { const d = new Date(ms); d.setDate(d.getDate() + days); return d.getTime(); };
const weekStart = (ms: number) => shift(startOfDay(ms), -((new Date(ms).getDay() + 6) % 7));
let week = weekStart(Date.now());
let calendar: Workspace | undefined;

function moveWeek(to: number) {
  week = weekStart(to);
  if (calendar) drawCalendar(calendar);
}
byId<HTMLButtonElement>("week-prev").onclick = () => moveWeek(shift(week, -7));
byId<HTMLButtonElement>("week-next").onclick = () => moveWeek(shift(week, 7));
byId<HTMLButtonElement>("week-today").onclick = () => moveWeek(Date.now());

export function drawCalendar(data: Workspace) {
  calendar = data;
  const today = startOfDay(Date.now());
  const byDay = new Map<number, Job[]>();
  for (const job of [...data.jobs].sort((a,b) => a.scheduledAt - b.scheduledAt)) {
    const day = startOfDay(job.scheduledAt);
    const list = byDay.get(day);
    if (list) list.push(job);
    else byDay.set(day, [job]);
  }
  const any = !!byDay.size;
  byId("empty-calendar").hidden = any;
  const agenda = byId("agenda");
  const strip = byId("day-strip");
  agenda.hidden = strip.hidden = !any;
  const end = shift(week, 6);
  byId("week-label").textContent = any ? monthDay.formatRange(week, end) : "";
  for (const id of ["week-prev", "week-next", "week-today"]) byId(id).hidden = !any;
  byId("week-today").hidden = !any || week === weekStart(today);
  agenda.replaceChildren();
  strip.replaceChildren();
  if (!any) return;

  // Strip: from the first loaded post (or last week) to two weeks out.
  const known = [...byDay.keys()];
  const from = weekStart(Math.min(shift(today, -7), week, ...known.map(d => Math.max(d, shift(today, -70)))));
  const to = shift(weekStart(Math.max(shift(today, 14), end, ...known.map(d => Math.min(d, shift(today, 120))))), 6);
  let focus: HTMLElement | undefined;
  for (let day = from; day <= to; day = shift(day, 1)) {
    const jobs = byDay.get(day) ?? [];
    const cell = action("", () => moveWeek(day), "day-cell");
    cell.setAttribute("aria-label", `${dayLabel.format(day)}, ${jobs.length} ${jobs.length === 1 ? "post" : "posts"}`);
    append(cell, el("small", "", weekday.format(day).slice(0, 1)), el("b", "", String(new Date(day).getDate())));
    const dots = el("span", "day-dots");
    for (const {tone, count} of tally(jobs)) for (let i = 0; i < Math.min(count, 2); i++) append(dots, el("i", "t-" + tone));
    append(cell, dots);
    cell.classList.toggle("in-week", day >= week && day <= end);
    cell.classList.toggle("today", day === today);
    if (day === week) focus = cell;
    append(strip, cell);
  }
  if (focus) strip.scrollLeft = focus.offsetLeft - strip.clientWidth / 2 + focus.offsetWidth * 3.5;

  let shown = 0;
  for (let i = 0; i < 7; i++) {
    const day = shift(week, i);
    const jobs = byDay.get(day) ?? [];
    shown += jobs.length;
    const column = el("section", "day");
    column.classList.toggle("today", day === today);
    column.classList.toggle("past", day < today);
    column.classList.toggle("quiet", !jobs.length);
    const head = el("h3", "day-head");
    append(head, el("span", "", weekday.format(day)), el("b", "", String(new Date(day).getDate())));
    head.title = dayLabel.format(day);
    append(column, head);
    let marked = day !== today;
    const now = () => { marked = true; const line = el("p", "now", "Now"); append(column, line); };
    for (const job of jobs) {
      if (!marked && job.scheduledAt > Date.now()) now();
      const [label, tone, mark] = statuses[job.status];
      const item = action("", () => openJob(job), "slot t-" + tone);
      item.title = `${job.title} · ${job.handle} · ${label}`;
      const top = el("span", "slot-top");
      append(top, network(job.provider, 18), el("time", "", timeLabel.format(job.scheduledAt)));
      const state = el("span", "slot-state");
      append(state, icon(mark, 13), label);
      append(item, top, el("strong", "", job.title), el("span", "slot-handle", job.handle), state);
      append(column, item);
    }
    if (!marked) now();
    append(agenda, column);
  }
  agenda.classList.toggle("bare", !shown);
}

