import type { Job, Workspace } from "../lib/contracts";
import { getPlatform } from "../lib/platforms";
import { append, action, all, api, badge, byId, bytes, el, hint, report, timestamp, toast } from "./workspace";
import { showScreen } from "./navigation";

const statuses: Record<Job["status"], string> = {
  scheduled: "Scheduled", queued: "Queued", processing: "Processing", waiting_for_quota: "Waiting for quota",
  needs_reconnect: "Needs reconnect", awaiting_creator_action: "Awaiting creator action",
  published: "Published", failed: "Failed", cancelled: "Cancelled",
};

const filter = byId<HTMLSelectElement>("job-filter");
filter.add(new Option("All statuses", ""));
for (const [key, label] of Object.entries(statuses)) filter.add(new Option(label, key));

const dayLabel = new Intl.DateTimeFormat(undefined, {dateStyle:"full"});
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
      card = el("article", "dash-card lift");
      const preview = el("video", "aspect-video w-full rounded-xl bg-black object-contain mb-4");
      preview.preload = "none";
      preview.controls = true;
      preview.playsInline = true;
      preview.src = "/api/media?id=" + encodeURIComponent(d.id);
      append(card, preview, el("strong"),
        hint(`${d.media.width}×${d.media.height} · ${Math.ceil(d.media.duration)}s · ${bytes(d.bytes)}`),
        hint(timestamp(d.createdAt)), action("Open draft →", () => open(d.id), "chip mt-3"));
      cards.set(d.id, card);
    }
    card.querySelector("strong")!.textContent = d.content.title || d.name;
    if (clips.children[index] !== card) clips.insertBefore(card, clips.children[index] || null);
    return {card, text: ((d.content.title || "") + " " + d.name).toLowerCase()};
  });
  clips.querySelector(":scope > p")?.remove();
  const none = hint("No matching clips.");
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
  byId("more-clips").hidden = !data.before;
  search.oninput = filterClips;
  filterClips();
}

async function updateJob(job: Job, verb: "retry" | "cancel" | "defer", refresh: () => Promise<void>, data: Workspace) {
  const prompt = verb === "retry" ? "Retry the originally approved post for" :
    verb === "defer" ? "Allow posting after YouTube’s next quota reset for" : "Cancel the pending post for";
  const price = job.provider === "x" && verb === "retry" ? "\nAutomated X post · " + data.xCost : "";
  if (!window.confirm(`${prompt} ${job.handle} (${job.title})?${price}`)) return;
  await api("job", {id: job.id, action: verb});
  toast("Request accepted. Checking the current status…");
  await refresh();
}

export function drawStats(data: Workspace) {
  const {usage} = data;
  const stats = byId("stats");
  stats.replaceChildren();
  for (const [label, value] of Object.entries({Published: usage.published, Pending: usage.pending, Clips: usage.drafts, Storage: bytes(usage.bytes)})) {
    const card = el("div", "lift dash-card");
    append(card, hint(label.toUpperCase()), el("strong", "mt-2 block font-display text-xl", String(value)));
    append(stats, card);
  }
}

export function drawResults(data: Workspace, refresh: () => Promise<void>) {
  const renderJobs = () => {
    const results = byId("results");
    results.replaceChildren();
    for (const job of data.jobs) {
      if (filter.value && filter.value !== job.status) continue;
      const row = el("article", "dash-card");
      row.id = "job-" + job.id;
      const top = el("div", "dash-row");
      const heading = el("div", "flex items-center gap-3 min-w-0");
      const info = el("div");
      append(info, el("strong", "", job.title), hint(getPlatform(job.provider)!.label + " · " + job.handle));
      append(heading, badge(job.provider), info);
      append(top, heading, el("strong", job.status === "published" ? "text-ok" : ["needs_reconnect", "failed"].includes(job.status) ? "text-warn" : "text-acc", statuses[job.status]));
      append(row, top, el("p", "hint mt-3", "Requested for " + timestamp(job.scheduledAt) + " · Updated " + timestamp(job.updatedAt)));
      if (job.providerId) append(row, hint("Provider ID · " + job.providerId));
      if (job.message) append(row, el("p", "mt-2", job.message));
      if (job.status === "awaiting_creator_action") append(row, hint("Open the TikTok inbox notification and finish editing in TikTok."));
      const controls = el("div", "flex flex-wrap gap-2 mt-3");
      const btn = (label: string, verb: "retry" | "cancel" | "defer") =>
        action(label, () => updateJob(job, verb, refresh, data).catch(report));
      if (job.url?.startsWith("https://")) {
        const link = el("a", "chip", "Open post ↗");
        link.href = job.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        append(controls, link);
      }
      if (job.status === "needs_reconnect") append(controls, action("Reconnect", () => showScreen("accounts")));
      if (!data.previewOnly && job.retryable) append(controls, btn("Retry this post", "retry"));
      if (!data.previewOnly && job.status === "waiting_for_quota" && job.message?.startsWith("Choose")) append(controls, btn("Defer until reset", "defer"));
      if (["scheduled","queued","waiting_for_quota","needs_reconnect"].includes(job.status)) append(controls, btn("Cancel", "cancel"));
      if (controls.childElementCount) append(row, controls);
      append(results, row);
    }
    if (!results.childElementCount) append(results, hint(filter.value ? "No matching results loaded." : "Your post results will appear here."));
  };
  filter.oninput = renderJobs;
  renderJobs();
}

export function drawCalendar(data: Workspace) {
  const agenda = byId("agenda");
  agenda.replaceChildren();
  const days = new Map<string, HTMLElement>();
  for (const job of [...data.jobs].sort((a,b) => a.scheduledAt - b.scheduledAt)) {
    const label = dayLabel.format(job.scheduledAt);
    if (!days.has(label)) {
      const day = el("article", "dash-card dash-stack");
      append(day, el("strong", "", label));
      days.set(label, day);
      append(agenda, day);
    }
    const item = action("", () => {
      filter.value = "";
      filter.dispatchEvent(new Event("input"));
      libraryView(true);
      showScreen("library");
      byId("job-" + job.id).scrollIntoView({block:"center"});
    }, "btn-ghost rounded-lg p-3 text-left");
    item.style.borderLeft = "3px solid " + getPlatform(job.provider)!.color;
    append(item, hint(timeLabel.format(job.scheduledAt) + " · " + statuses[job.status]),
      el("strong", "", job.title), hint(getPlatform(job.provider)!.label + " · " + job.handle));
    append(days.get(label)!, item);
  }
  byId("empty-calendar").hidden = !!days.size;
}
