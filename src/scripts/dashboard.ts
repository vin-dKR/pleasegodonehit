import type { Account, Content, Draft, Options, Workspace } from "../lib/contracts";
import { PLATFORMS, YOUTUBE_CHANNELS_PER_CLIP, type PlatformKey } from "../lib/platforms";
import { upload } from "./upload";
import { currentScreen, showScreen, startNavigation } from "./navigation";
import { renderOptions, reviewRow, youtubeNotice, youtubeVisibilitySummary } from "./post-options";
import { drawCalendar, drawLibrary, drawResults, drawStats, libraryView, onLibraryChange, viewingJobs } from "./results";
import {
  accountBrowser, indexAccounts, append, action, all, api, badge, byId, bytes, el, hint, message, problem, report, timestamp, toast, zone,
} from "./workspace";

const input = (id: string) => byId<HTMLInputElement>(id);
const button = (id: string) => byId<HTMLButtonElement>(id);
const dialog = (id: string) => byId<HTMLDialogElement>(id);
const preview = byId<HTMLVideoElement>("preview");
const composer = byId<HTMLFormElement>("composer");
const selected = new Set<string>();
const fields = new Map<string, Options>();
let workspace: Workspace;
let current: Draft | undefined;
let transfer: AbortController | undefined;
let later = false;
let dirty = false;
let saving: Promise<void> | undefined;
let autosave: number | undefined;
let confirmed: { id: string; revision: number; key: string; content: Content } | undefined;

let accountIndex: ReturnType<typeof indexAccounts>;
const accounts = new Map<string,Account>();
const account = (id: string) => accounts.get(id);
const optionCards = new Map<string,HTMLElement>();
let syncSelection: (() => void) | undefined;
let opening: {id?:string;controller:AbortController} | undefined;
let reviewRequest: AbortController | undefined;

function cancelOpening() {
  opening?.controller.abort();
  opening = undefined;
}
function resetOptions() {
  optionCards.clear();
  byId("options").replaceChildren();
}

function localInput(epoch?: number | null) {
  if (!epoch) return "";
  return new Date(epoch - new Date(epoch).getTimezoneOffset() * 60000).toISOString().slice(0,16);
}

function epoch(id: string) {
  const value = input(id).value;
  return value ? new Date(value).getTime() : null;
}

function readContent(): Content {
  return {
    title: input("title").value,
    targets: Array.from(selected, id => ({id, options: {...fields.get(id)!}})),
    scheduledAt: later ? epoch("scheduled") : null,
    deadline: epoch("deadline"),
    defer: !byId("quota-controls").hidden && input("defer").checked,
    rights: input("rights").checked,
    music: input("music").checked,
    disclosures: input("disclosures").checked,
  };
}

// Send one revision at a time. A save finishing after a new keystroke
// must never clear that keystroke or make a second write use the old revision.
async function writeChanges() {
  while (dirty && current) {
    const draft = current;
    const content = readContent();
    dirty = false;
    message("save-state", "Saving…");
    try {
      const {revision} = await api<{revision:number}>("draft", {id: draft.id, revision: draft.revision, content});
      // A workspace read started before this save may still contain the old revision.
      clipRead++;
      draft.revision = revision;
      draft.content = content;
      const index = workspace.drafts.findIndex(d => d.id === draft.id);
      if (index >= 0) workspace.drafts[index] = draft;
      clipsChanged();
      if (current === draft) message("save-state", "Saved · revision " + revision);
    } catch (e) {
      dirty = true;
      message("save-state", "Unsaved · " + problem(e));
      throw e;
    }
  }
}

async function save() {
  clearTimeout(autosave);
  if (saving) await saving;
  if (dirty && current) {
    saving = writeChanges().finally(() => saving = undefined);
    await saving;
  }
}

function edited() {
  if (!current) return;
  cancelOpening();
  dirty = true;
  confirmed = undefined;
  message("validation");
  message("save-state", "Unsaved changes");
  clearTimeout(autosave);
  autosave = window.setTimeout(() => save().catch(report), 600);
}

function timing(schedule: boolean) {
  later = schedule;
  byId("time-field").hidden = !later;
  input("scheduled").required = later;
  for (const b of all("[data-timing]")) {
    const active = (b.dataset.timing === "later") === later;
    b.classList.toggle("active",active);
    b.setAttribute("aria-pressed",String(active));
  }
}

function choose(a: Account) {
  if (!current) {
    toast("Upload a clip or open a draft before choosing destinations.", true);
    return;
  }
  if (selected.has(a.id)) {
    selected.delete(a.id);
    fields.delete(a.id);
  } else {
    selected.add(a.id);
    const options: Options = {caption:"", privacy:""};
    if (a.provider === "youtube") options.title = input("title").value;
    if (a.provider === "instagram" || a.provider === "facebook") options.privacy = "public";
    if (a.provider === "x") options.privacy = "account";
    fields.set(a.id, options);
  }
  drawOptions();
  edited();
}

function drawOptions() {
  byId("selected").textContent = selected.size + " SELECTED";
  composer.hidden = !current || !selected.size;
  syncSelection?.();
  for (const [id,node] of optionCards) {
    if (selected.has(id)) continue;
    node.remove();
    optionCards.delete(id);
  }
  if (!current) return;
  showQuota();
  for (const id of selected) {
    if (optionCards.has(id)) continue;
    const node = renderOptions(account(id), fields.get(id)!, workspace, current, () => {
      selected.delete(id);
      fields.delete(id);
      drawOptions();
      edited();
    });
    optionCards.set(id, node);
    append(byId("options"), node);
  }
}

function selectedYouTubeCount() {
  return Array.from(selected).filter(id => account(id)?.provider === "youtube").length;
}

function showQuota() {
  const count = selectedYouTubeCount();
  byId("quota-controls").hidden = !count;
  if (!count) return;
  const {remaining, reset} = workspace.quota;
  byId("quota").textContent = `YouTube · ${count} ${count === 1 ? "channel needs 1 upload call" : "channels need " + count + " upload calls"}. ${remaining} left in the shared quota. Resets at Pacific midnight (${timestamp(reset)}).`;
}

function setDraft(draft?: Draft) {
  current = draft;
  dirty = false;
  confirmed = undefined;
  selected.clear();
  fields.clear();
  resetOptions();
  const url = new URL(location.href);
  if (draft) url.searchParams.set("draft", draft.id);
  else url.searchParams.delete("draft");
  url.searchParams.delete("notice");
  if (url.href !== location.href) history.replaceState(null, "", url);
  byId("asset").hidden = !draft;
  byId("recent").hidden = !!draft || !workspace.drafts.length;
  byId("dropzone").hidden = !!draft || !!transfer;
  if (preview.hasAttribute("src")) {
    preview.pause();
    preview.removeAttribute("src");
    preview.load();
  }
  if (draft) {
    const {content, media} = draft;
    preview.src = "/api/media?id=" + encodeURIComponent(draft.id);
    byId("filename").textContent = draft.name;
    byId("metadata").textContent = `${media.width}×${media.height} · ${Math.ceil(media.duration)}s · ${bytes(draft.bytes)}`;
    input("title").value = content.title ?? draft.name.replace(/\.[^.]+$/, "").slice(0,100);
    message("save-state", "Private draft · revision " + draft.revision);
    timing(!!content.scheduledAt);
    input("scheduled").value = localInput(content.scheduledAt);
    input("deadline").value = localInput(content.deadline);
    input("defer").checked = !!content.defer;
    for (const key of ["rights","music","disclosures"]) input(key).checked = false;
    for (const t of content.targets || []) {
      selected.add(t.id);
      fields.set(t.id, {...t.options, consent: false});
    }
  }
  message("validation");
  message("upload-error");
  drawOptions();
}

async function fetchDraft(id: string, signal: AbortSignal) {
  const draft = await api<Draft>("draft?id=" + encodeURIComponent(id), undefined, signal);
  if (draft.id !== id || draft.summary) throw new Error("Draft unavailable. Refresh the library and try again.");
  return draft;
}

// Opening a second clip or leaving the screen supersedes an in-flight read.
// A write in progress must finish first so a late revision cannot change the next editor.
async function openDraft(id?: string) {
  if (transfer) throw new Error("Finish or cancel your current upload first.");
  if (opening && id === opening.id) return;
  cancelOpening();
  const request = opening = {id,controller:new AbortController()};
  const {signal} = request.controller;
  try {
    if (saving || dirty) await save();
    if (signal.aborted) return;
    let draft = id ? workspace.drafts.find(d => d.id === id) : undefined;
    if (id && (!draft || draft.summary)) {
      draft = await fetchDraft(id, signal);
      if (signal.aborted) return;
      const index = workspace.drafts.findIndex(d => d.id === id);
      const existing = workspace.drafts[index];
      if (existing && existing.revision > draft.revision) throw new Error("Clip changed. Please open it again.");
      if (existing) workspace.drafts[index] = draft;
      else workspace.drafts.unshift(draft);
      clipsChanged();
    }
    if (draft !== current) setDraft(draft);
    opening = undefined;
    showScreen("upload");
  } catch (e) {
    if (!signal.aborted) throw e;
  } finally {
    if (opening === request) opening = undefined;
  }
}

async function sendFile(file: File) {
  if (!workspace.storage || transfer || current) return;
  cancelOpening();
  const controller = transfer = new AbortController();
  byId("uploading").hidden = false;
  byId("dropzone").hidden = byId("recent").hidden = true;
  byId("upload-name").textContent = file.name;
  message("upload-error");
  const progress = (n: number) => {
    byId<HTMLProgressElement>("progress").value = n;
    byId("upload-status").textContent = n >= 100 ? "Checking your clip…" : Math.floor(n) + "% uploaded";
  };
  progress(0);
  try {
    const id = await upload(file,progress,controller.signal);
    const draft = await fetchDraft(id, controller.signal);
    if (controller.signal.aborted) return;
    clipRead++;
    resultRead++;
    const index = workspace.drafts.findIndex(d => d.id === id);
    if (index >= 0) workspace.drafts.splice(index, 1);
    else {
      workspace.usage.drafts++;
      workspace.usage.bytes += draft.bytes;
    }
    workspace.drafts.unshift(draft);
    setDraft(draft);
    clipsChanged();
    usageChanged();
    toast("Clip verified. Your private draft is ready.");
  } catch (e) {
    message("upload-error", controller.signal.aborted ? "Upload cancelled." : problem(e));
  } finally {
    transfer = undefined;
    byId("uploading").hidden = true;
    byId("dropzone").hidden = !!current;
    byId("recent").hidden = !!current || !workspace.drafts.length;
  }
}

const drop = button("dropzone");
drop.onclick = () => input("video-file").click();
input("video-file").onchange = () => {
  const file = input("video-file").files?.[0];
  if (file) void sendFile(file);
  input("video-file").value = "";
};
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("drag"); };
drop.ondragleave = () => drop.classList.remove("drag");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("drag");
  const files = e.dataTransfer?.files;
  if (files?.length === 1 && files[0]) void sendFile(files[0]);
  else toast("Drop one clip at a time.", true);
};
button("abort").onclick = () => transfer?.abort();
button("new-draft").onclick = () => openDraft().catch(report);
button("save").onclick = () => save().then(() => toast("Draft saved.")).catch(report);
input("title").oninput = edited;
composer.oninput = edited;
for (const btn of all("[data-timing]")) btn.onclick = () => { timing(btn.dataset.timing === "later"); edited(); };
for (const tag of all("[data-zone]")) tag.textContent = zone;

async function review() {
  if (!current || !selected.size || button("review").disabled) return;
  if (!input("title").value.trim()) throw new Error("Give this draft a name.");
  const youtubeCount = selectedYouTubeCount();
  if (youtubeCount > YOUTUBE_CHANNELS_PER_CLIP) {
    throw new Error(`You selected ${youtubeCount} YouTube channels. Choose up to ${YOUTUBE_CHANNELS_PER_CLIP} for this clip.`);
  }
  const duplicates = PLATFORMS.filter(p => p.key !== "youtube").map(p => {
    const matching = Array.from(selected).filter(id => account(id)?.provider === p.key &&
      !(p.key === "facebook" && fields.get(id)?.crosspost));
    return matching.length > 1 ? p.label + " · " + matching.map(id => account(id)?.handle).join(", ") : "";
  }).filter(Boolean);
  if (duplicates.length) throw new Error("Choose one original for each of these networks. Review " + duplicates.join(" / ") + ".");
  if (composer.querySelector('[data-ready="false"]')) throw new Error("Check the highlighted accounts and wait for current creator settings.");
  if (["scheduled","deadline"].some(id => (id !== "scheduled" || later) && input(id).value && localInput(epoch(id)) !== input(id).value)) {
    throw new Error("That local time does not exist. Choose a valid time in " + zone + ".");
  }
  cancelOpening();
  const request = reviewRequest = new AbortController();
  button("review").disabled = true;
  document.querySelector<HTMLElement>(".workspace-grid")!.inert = true;
  try {
    await save();
    if (request.signal.aborted) return;
    const content = readContent();
    const payload = {id: current.id, revision: current.revision, key: crypto.randomUUID(), content};
    await api("distribute", {...payload, review:true}, request.signal);
    if (request.signal.aborted) return;
    confirmed = workspace.previewOnly ? undefined : payload;
    button("publish").hidden = !!workspace.previewOnly;
    const live = workspace.localYouTubeLive && !workspace.previewOnly && youtubeCount === content.targets.length;
    const scheduled = !!content.scheduledAt;
    byId("confirmation-heading").textContent = live
      ? scheduled ? "Schedule YouTube uploads?" : "Publish to YouTube now?"
      : "Ready for the world?";
    message("live-visibility", live ? youtubeVisibilitySummary(content.targets) : "");
    const summary = byId("summary");
    const player = el("video", "max-h-56 w-full rounded-xl bg-black");
    player.controls = player.playsInline = true;
    player.preload = "metadata";
    player.src = preview.src;
    preview.pause();
    const timing = content.scheduledAt ? "Start at " + timestamp(content.scheduledAt) : "Start now";
    summary.replaceChildren(el("strong", "", current.name), player, el("strong", "", timing));
    if (youtubeCount > 1) {
      append(summary, hint(`${youtubeCount} YouTube channels · ${youtubeCount} separate uploads. Check each channel’s visibility below.`));
    }
    if (content.deadline) append(summary, hint("Start by " + timestamp(content.deadline)));
    if (content.defer) append(summary, hint("YouTube may defer until quota resets."));
    for (const target of content.targets) append(summary, reviewRow(account(target.id)!, target.options, workspace));
    if (workspace.previewOnly) {
      append(summary, el("p","text-warn","Preview only. This workspace can connect accounts, save drafts and review posts. Publishing and scheduling are disabled."));
    } else append(summary, hint("Processing may take a few minutes. Track each destination in Library → Post results."));
    if (!workspace.previewOnly && youtubeCount) {
      append(summary, youtubeNotice(scheduled));
    }
    const draftOnly = content.targets.every(t => t.options.mode === "draft");
    const verb = scheduled ? "Schedule" : draftOnly ? "Send draft" : "Publish";
    const destination = live ? "YouTube channel" : "destination";
    button("publish").textContent = workspace.previewOnly ? "" : `${verb} · ${content.targets.length} ${destination}${content.targets.length === 1 ? "" : "s"}`;
    message("publish-error");
    dialog("confirmation").showModal();
  } catch (error) {
    if (!request.signal.aborted) throw error;
  } finally {
    reviewRequest = undefined;
    document.querySelector<HTMLElement>(".workspace-grid")!.inert = false;
    button("review").disabled = false;
  }
}

composer.onsubmit = (e) => {
  e.preventDefault();
  void review().catch(error => message("validation", problem(error)));
};
dialog("confirmation").onclose = () => {
  confirmed = undefined;
  byId("summary").querySelector("video")?.pause();
  byId("summary").replaceChildren();
};
dialog("confirmation").oncancel = e => { if (button("publish").disabled) e.preventDefault(); };
button("publish").onclick = async () => {
  if (!confirmed || workspace.previewOnly || button("publish").disabled) return;
  const close = dialog("confirmation").querySelector<HTMLButtonElement>("[data-close]")!;
  button("publish").disabled = close.disabled = true;
  try {
    await api("distribute",confirmed);
    dialog("confirmation").close();
    setDraft();
    byId<HTMLSelectElement>("job-filter").value = "";
    libraryView(true);
    showScreen("library");
    toast("Request accepted. Watch each result here.");
    await refreshResults().catch(report);
  } catch (e) {
    message("publish-error", problem(e));
  } finally {
    button("publish").disabled = close.disabled = false;
  }
};

let connecting = false;
async function startConnect(provider: PlatformKey) {
  if (connecting) return;
  if (transfer) return toast("Finish or cancel the upload before connecting an account.", true);
  if (provider === "x" && !window.confirm("Connect to X? Profile lookup may use API credits. " + workspace.xCost)) return;
  connecting = true;
  const name = PLATFORMS.find(p => p.key === provider)!.label;
  const feedback = "Opening " + name + "…";
  message("connect-error");
  message("connect-status", feedback);
  if (!dialog("link").open) toast(feedback);
  try {
    await save();
    const {url} = await api<{url:string}>("connect", {provider,draft:current?.id});
    location.assign(url);
  } catch (e) {
    connecting = false;
    message("connect-status");
    if (dialog("link").open) message("connect-error",problem(e));
    else report(e);
  }
}

async function changeAccount(a: Account, mode: "group" | "disconnect") {
  const group = mode === "group" ? window.prompt("Group for " + a.handle, a.group)?.trim() : undefined;
  if (mode === "group" && group === undefined) return;
  if (mode === "disconnect" && !window.confirm("Disconnect " + a.handle + " and cancel its pending posts?")) return;
  const result = await api<{ok:boolean;revoked?:boolean}>("account",{id:a.id, action:mode, group});
  if (result.revoked === false) {
    toast("Disconnected here. The provider may retain access for other accounts. Manage app permissions on the network.");
  }
  await refresh();
}

function accountsChanged() {
  accountIndex = indexAccounts(workspace);
  accounts.clear();
  for (const {account} of accountIndex) accounts.set(account.id,account);
  const count = accounts.size;
  syncSelection = undefined;
  invalid.add("accounts");
  invalid.add("upload");
  byId("account-count").textContent = count + (count === 1 ? " account" : " accounts");
  button("connect").textContent = button("add-another").textContent = count ? "+ Add another" : "+ Connect account";
  byId("first-account").hidden = !!count;
  for (const id of ["providers", "first-providers"]) {
    const container = byId(id);
    container.replaceChildren();
    for (const p of PLATFORMS) {
      const enabled = workspace.providers[p.key];
      const btn = action("", () => startConnect(p.key), "dest");
      btn.disabled = !enabled;
      const info = el("span", "flex-1");
      const permission: Record<PlatformKey,string> = {
        youtube:"View your channel and upload videos", instagram:"Find eligible professional accounts and publish Reels",
        facebook:"Find Pages you manage and publish Page videos", tiktok:"Access creator details and send approved videos",
        x:"View your profile, upload media and create posts",
      };
      append(info, el("strong","",p.label),hint(enabled ? permission[p.key] : "Unconfigured"));
      append(btn, badge(p.key), info, el("span","text-acc",enabled ? "Connect →" : "—"));
      append(container, btn);
    }
  }
}

const invalid = new Set(["accounts","upload","clips","jobs","calendar","analytics"]);
function drawActive() {
  const screen = currentScreen();
  const view = screen === "library" ? (viewingJobs() ? "jobs" : "clips") : screen;
  if (!invalid.delete(view)) return;
  const opts = {selected, connect:startConnect, change:(a:Account, mode:"disconnect"|"group") => changeAccount(a,mode).catch(report)};
  switch (view) {
    case "upload": syncSelection = accountBrowser("picker",workspace,accountIndex,{...opts, choose}); break;
    case "accounts": accountBrowser("connections",workspace,accountIndex,opts); break;
    case "clips": drawLibrary(workspace, id => openDraft(id).catch(report)); break;
    case "jobs": drawResults(workspace, refreshResults); break;
    case "calendar": drawCalendar(workspace); break;
    case "analytics": drawStats(workspace); break;
  }
}

function clipsChanged() {
  invalid.add("clips");
  const recents = byId("recents");
  recents.replaceChildren();
  for (const d of workspace.drafts.slice(0,3)) {
    append(recents, action(d.content.title || d.name, () => openDraft(d.id).catch(report), "btn-ghost rounded-xl p-3 text-left"));
  }
  byId("recent").hidden = !!current || !!transfer || !workspace.drafts.length;
  drawActive();
}

function usageChanged() {
  invalid.add("analytics");
  const {published,pending} = workspace.usage;
  byId("usage").textContent = `${published} published · ${pending} pending`;
  drawActive();
}

function jobsChanged() {
  invalid.add("jobs");
  invalid.add("calendar");
  for (const btn of all("[data-more-jobs]")) btn.hidden = !workspace.jobsBefore;
  drawActive();
}

function drawOverview() {
  byId("youtube-live").hidden = !workspace.localYouTubeLive || !!workspace.previewOnly;
  drop.disabled = !workspace.storage;
  byId("storage-state").textContent = workspace.storage ? "Browse files" : "Private storage is not configured yet";
  accountsChanged();
  clipsChanged();
  usageChanged();
  jobsChanged();
}

function fetchWorkspace(params: Record<string,string> = {}) {
  return api<Workspace>("workspace?" + new URLSearchParams(params));
}

type Results = Pick<Workspace,"jobs"|"jobsBefore"|"usage"|"quota">;
type Clips = Pick<Workspace,"drafts"|"before">;
let fullRead = 0;
let resultRead = 0;
let clipRead = 0;
let polling = false;
let loadingClips = false;
let loadingJobs = false;
async function refresh() {
  const token = ++fullRead;
  const resultToken = ++resultRead;
  const clipToken = ++clipRead;
  const data = await fetchWorkspace(current ? {draft:current.id} : {});
  if (token !== fullRead) return;
  if (resultToken !== resultRead) {
    data.jobs = workspace.jobs;
    data.jobsBefore = workspace.jobsBefore;
    data.usage = workspace.usage;
    data.quota = workspace.quota;
  }
  if (clipToken !== clipRead) {
    data.drafts = workspace.drafts;
    data.before = workspace.before;
  } else {
    // List responses can contain summaries. Keep a matching hydrated revision
    // so a refresh doesn't force a second read when reopening the same clip.
    const cached = new Map(workspace.drafts.map(d => [d.id, d]));
    data.drafts = data.drafts.map(d => {
      const previous = cached.get(d.id);
      return previous && !previous.summary && previous.revision === d.revision ? previous : d;
    });
  }
  workspace = data;
  drawOverview();
  if (current) {
    resetOptions();
    drawOptions();
  }
}

async function refreshResults() {
  const token = ++resultRead;
  const {jobs,jobsBefore,usage,quota} = await api<Results>("workspace?scope=results");
  if (token !== resultRead) return;
  workspace.usage = usage;
  workspace.quota = quota;
  showQuota();
  usageChanged();
  if (workspace.jobsBefore !== jobsBefore || JSON.stringify(jobs) !== JSON.stringify(workspace.jobs)) {
    workspace.jobs = jobs;
    workspace.jobsBefore = jobsBefore;
    jobsChanged();
  }
}

async function loadMore(jobs: boolean) {
  if (jobs) {
    const cursor = workspace.jobsBefore;
    if (!cursor || loadingJobs) return;
    loadingJobs = true;
    const token = ++resultRead;
    try {
      const data = await api<Results>("workspace?scope=results&jobsBefore="+encodeURIComponent(cursor));
      if (token !== resultRead) return;
      const ids = new Set(workspace.jobs.map(j => j.id));
      workspace.jobs.push(...data.jobs.filter(j => !ids.has(j.id)));
      workspace.jobsBefore = data.jobsBefore;
      jobsChanged();
    } finally { loadingJobs = false; }
  } else {
    const cursor = workspace.before;
    if (!cursor || loadingClips) return;
    loadingClips = true;
    const token = ++clipRead;
    try {
      const data = await api<Clips>("workspace?scope=clips&before="+encodeURIComponent(cursor));
      if (token !== clipRead) return;
      const ids = new Set(workspace.drafts.map(d => d.id));
      workspace.drafts.push(...data.drafts.filter(d => !ids.has(d.id)));
      workspace.before = data.before;
      clipsChanged();
    } finally { loadingClips = false; }
  }
}

for (const b of all('[data-go="library"]')) b.addEventListener("click", () => libraryView(b.hasAttribute("data-results")));
for (const b of all("[data-refresh]")) b.onclick = () => refresh().catch(report);
for (const b of all("[data-more-jobs]")) b.onclick = () => loadMore(true).catch(report);
button("more-clips").onclick = () => loadMore(false).catch(report);
button("connect").onclick = () => { message("connect-error"); dialog("link").showModal(); };
for (const btn of all("[data-profile]")) btn.onclick = () => dialog("profile").showModal();
for (const btn of all("[data-close]")) btn.onclick = () => btn.closest("dialog")?.close();
byId<HTMLFormElement>("delete").onsubmit = async e => {
  e.preventDefault();
  const form = byId("delete");
  const submit = form.querySelector("button")!;
  submit.disabled = true;
  try {
    const {url} = await api<{url:string}>("delete",{confirm:"DELETE"});
    transfer?.abort();
    transfer = undefined;
    dirty = false;
    location.assign(url);
  } catch (error) {
    const detail = form.querySelector("p")!;
    detail.hidden = false;
    detail.textContent = problem(error);
    submit.disabled = false;
  }
};

window.addEventListener("beforeunload", e => {
  if (dirty || saving || transfer) e.preventDefault();
});
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });

async function init() {
  const params = new URL(location.href).searchParams;
  const id = params.get("draft");
  const initial = document.getElementById("initial-workspace");
  const embedded: Workspace | null = JSON.parse(initial?.textContent || "null");
  initial?.remove();
  workspace = embedded ?? await fetchWorkspace(id ? {draft:id} : {});
  document.dispatchEvent(new CustomEvent("workspace-theme",{detail:workspace.theme}));
  const draft = id ? workspace.drafts.find(d => d.id === id) : undefined;
  message("notice", id && !draft ? "That draft is unavailable. Open a clip from your library." : "");
  const notice = params.get("notice");
  if (notice) toast(notice.slice(0, 250));
  drawOverview();
  setDraft(draft?.summary ? undefined : draft);
  const navigate = () => {
    cancelOpening();
    reviewRequest?.abort();
    drawActive();
  };
  onLibraryChange(navigate);
  startNavigation(navigate);
  if (draft?.summary) void openDraft(draft.id).catch(report);
  // A refresh only reads durable status. Never infer success from elapsed time.
  window.setInterval(() => {
    if (document.hidden || polling || loadingJobs || !workspace.usage.pending) return;
    if (currentScreen() !== "library" || !viewingJobs() || workspace.jobs.length > 40) return;
    polling = true;
    void refreshResults().catch(report).finally(() => polling = false);
  }, 15000);
}
void init().catch(e => {
  message("notice",problem(e) + " ");
  append(byId("notice"), action("Reload", () => location.reload()));
});
