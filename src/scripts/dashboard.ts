import type { Account, Content, Draft, Options, Workspace } from "../lib/contracts";
import { PLATFORMS, YOUTUBE_CHANNELS_PER_CLIP, type PlatformKey } from "../lib/platforms";
import { upload } from "./upload";
import { ask } from "./ask";
import { currentScreen, paletteSource, showScreen, startNavigation } from "./navigation";
import { renderOptions, reviewRow, youtubeNotice, youtubeVisibilitySummary } from "./post-options";
import { frame, player, poster } from "./player";
import { ago, calm, clock, icon, network, slide, track } from "./workspace";
import { celebrate, dropAnywhere, mock, oops, readiness, walk } from "./polish";
import { drawCalendar, drawLibrary, drawResults, drawStats, libraryView, onLibraryChange, viewingJobs } from "./results";
import {
  accountBrowser, indexAccounts, append, action, all, api, byId, bytes, el, hint, message, problem, report, timestamp, toast, zone,
} from "./workspace";

const input = (id: string) => byId<HTMLInputElement>(id);
const button = (id: string) => byId<HTMLButtonElement>(id);
const dialog = (id: string) => byId<HTMLDialogElement>(id);
const preview = byId<HTMLVideoElement>("preview");
const composer = byId<HTMLFormElement>("composer");
const stage = player(preview);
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

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
function saveState(state: SaveState, text: string) {
  message("save-state", text);
  byId("save-state").dataset.state = state;
  byId("save-state").title = current ? "Revision " + current.revision : "";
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
    saveState("saving", "Saving…");
    try {
      const {revision} = await api<{revision:number}>("draft", {id: draft.id, revision: draft.revision, content});
      // A workspace read started before this save may still contain the old revision.
      clipRead++;
      draft.revision = revision;
      draft.content = content;
      const index = workspace.drafts.findIndex(d => d.id === draft.id);
      if (index >= 0) workspace.drafts[index] = draft;
      clipsChanged();
      if (current === draft && !dirty) saveState("saved", "Saved");
    } catch (e) {
      dirty = true;
      saveState("error", "Unsaved · " + problem(e));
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
  saveState("dirty", "Unsaved changes");
  ready();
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
    drop.classList.remove("nudge");
    void drop.offsetWidth;
    drop.classList.add("nudge");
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
    focused = a.id;
  }
  drawOptions();
  edited();
}

// The destination being edited drives the overlay on the stage.
let focused: string | undefined;
const showMock = () => {
  const id = focused && selected.has(focused) ? focused : selected.values().next().value;
  mock(current, id ? account(id) : undefined, id ? fields.get(id) : undefined);
};
const ready = () => {
  showMock();
  readiness(Array.from(selected, id => ({id, account: account(id), card: optionCards.get(id)})), conflicts(), focused, id => {
    focused = id;
    ready();
  });
};
composer.addEventListener("focusin", e => {
  const id = (e.target as HTMLElement).closest<HTMLElement>("[data-account]")?.dataset.account;
  if (id && id !== focused) { focused = id; ready(); }
});
// TikTok creator settings arrive later than the card they belong to.
new MutationObserver(() => ready()).observe(byId("options"), {childList:true, subtree:true, attributes:true, attributeFilter:["data-ready"]});

function drawOptions() {
  const tally = byId("selected");
  const label = selected.size + " SELECTED";
  if (tally.textContent !== label) {
    tally.textContent = label;
    tally.classList.toggle("some", !!selected.size);
    if (!calm()) tally.animate([{transform:"translateY(-5px)", opacity:0}, {transform:"none", opacity:1}], {duration:220, easing:"cubic-bezier(.2,.8,.2,1)"});
  }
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
  ready();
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
  focused = undefined;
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
    byId("filename").title = draft.name;
    byId("metadata").textContent = `${media.width}×${media.height} · ${clock(Math.ceil(media.duration))} · ${bytes(draft.bytes)}`;
    stage.parentElement!.style.setProperty("--ar", String(media.width / media.height));
    input("title").value = content.title ?? draft.name.replace(/\.[^.]+$/, "").slice(0,100);
    saveState("idle", "Private draft");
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
  // Show the clip straight from disk while it uploads.
  const local = URL.createObjectURL(file);
  const glance = el("video");
  glance.muted = glance.loop = glance.autoplay = glance.playsInline = true;
  glance.onloadeddata = () => byId("local-frame").replaceChildren(glance);
  glance.src = local;
  const title = document.title;
  const started = Date.now();
  let first: number | undefined;
  const progress = (n: number) => {
    byId<HTMLProgressElement>("progress").value = n;
    byId("upload-percent").textContent = String(Math.floor(n));
    byId("uploading").style.setProperty("--done", String(n / 100));
    walk(n / 100);
    document.title = n >= 100 ? "Checking your clip…" : Math.floor(n) + "% · " + file.name;
    // A resumed file starts part way, so measure speed from the first reading.
    first ??= n;
    const seconds = (Date.now() - started) / 1000;
    const rate = seconds > 1.5 ? (n - first) / seconds : 0;
    const left = rate > 0 ? (100 - n) / rate : 0;
    const speed = rate > 0 ? ` · ${bytes(rate / 100 * file.size)}/s · ${left > 90 ? Math.round(left / 60) + " min" : Math.max(1, Math.round(left)) + " sec"} left` : "";
    byId("upload-status").textContent = n >= 100 ? "Checking your clip…" : bytes(file.size * n / 100) + " of " + bytes(file.size) + speed;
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
    oops();
  } finally {
    transfer = undefined;
    document.title = title;
    glance.onloadeddata = null;
    glance.removeAttribute("src");
    glance.load();
    byId("local-frame").replaceChildren(icon("library", 26));
    URL.revokeObjectURL(local);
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
// Drop anywhere on the upload screen, not only on the target.
dropAnywhere(() => currentScreen() === "upload" && !current && !transfer && !!workspace?.storage, files => {
  if (files.length === 1 && files[0]) void sendFile(files[0]);
  else {
    oops();
    toast("Drop one clip at a time.", true);
  }
});
button("abort").onclick = () => transfer?.abort();
button("new-draft").onclick = () => openDraft().catch(report);
button("save").onclick = () => save().then(() => toast("Draft saved.")).catch(report);
input("title").oninput = edited;
composer.oninput = edited;
for (const btn of all("[data-timing]")) btn.onclick = () => { timing(btn.dataset.timing === "later"); edited(); };
for (const tag of all("[data-zone]")) tag.textContent = zone.replaceAll("_", " ");
for (const control of all("[data-segs]")) {
  track(control);
  new MutationObserver(() => slide(control)).observe(control, {subtree:true, attributes:true, attributeFilter:["class"]});
}
// Common release times. Each one fills in the field above it.
for (const [label, days, hour] of [["Tonight 8 PM", 0, 20], ["Tomorrow noon", 1, 12], ["Tomorrow 8 PM", 1, 20]] as const) {
  const at = () => { const d = new Date(); d.setDate(d.getDate() + days); return d.setHours(hour, 0, 0, 0); };
  const quick = action(label, () => {
    input("scheduled").value = localInput(at());
    edited();
  });
  quick.hidden = at() < Date.now() + 10 * 60000;
  append(byId("quick-times"), quick);
}

// Networks that take one original per clip but have several picked.
function conflicts() {
  return PLATFORMS.filter(p => p.key !== "youtube").map(p => {
    const matching = Array.from(selected).filter(id => account(id)?.provider === p.key &&
      !(p.key === "facebook" && fields.get(id)?.crosspost));
    return matching.length > 1 ? p.label + " · " + matching.map(id => account(id)?.handle).join(", ") : "";
  }).filter(Boolean);
}

async function review() {
  if (!current || !selected.size || button("review").disabled) return;
  if (!input("title").value.trim()) throw new Error("Give this draft a name.");
  const youtubeCount = selectedYouTubeCount();
  if (youtubeCount > YOUTUBE_CHANNELS_PER_CLIP) {
    throw new Error(`You selected ${youtubeCount} YouTube channels. Choose up to ${YOUTUBE_CHANNELS_PER_CLIP} for this clip.`);
  }
  const duplicates = conflicts();
  if (duplicates.length) throw new Error("Choose one original for each of these networks. Review " + duplicates.join(" / ") + ".");
  if (composer.querySelector('[data-ready="false"]')) throw new Error("Check the highlighted accounts and wait for current creator settings.");
  if (["scheduled","deadline"].some(id => (id !== "scheduled" || later) && input(id).value && localInput(epoch(id)) !== input(id).value)) {
    throw new Error("That local time does not exist. Choose a valid time in " + zone + ".");
  }
  cancelOpening();
  const request = reviewRequest = new AbortController();
  button("review").disabled = true;
  button("review").classList.add("busy");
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
    const video = el("video");
    video.playsInline = true;
    video.preload = "metadata";
    video.src = preview.src;
    preview.pause();
    const timing = content.scheduledAt ? "Start at " + timestamp(content.scheduledAt) : "Start now";
    const clip = el("div", "review-clip");
    append(clip, video);
    player(video).style.setProperty("--ar", String(current.media.width / current.media.height));
    append(clip, el("p", "hint", current.name));
    const rows = el("div", "review-list");
    const start = el("p", "review-time");
    append(start, icon(content.scheduledAt ? "clock" : "bolt", 17), el("strong", "", timing));
    if (content.scheduledAt) append(start, el("span", "hint", ago(content.scheduledAt)));
    append(rows, start);
    summary.replaceChildren(clip, rows);
    if (youtubeCount > 1) {
      append(rows, hint(`${youtubeCount} YouTube channels · ${youtubeCount} separate uploads. Check each channel’s visibility below.`));
    }
    if (content.deadline) append(rows, hint("Start by " + timestamp(content.deadline)));
    if (content.defer) append(rows, hint("YouTube may defer until quota resets."));
    for (const target of content.targets) append(rows, reviewRow(account(target.id)!, target.options, workspace));
    if (workspace.previewOnly) {
      append(rows, el("p","problem","Preview only. This workspace can connect accounts, save drafts and review posts. Publishing and scheduling are disabled."));
    } else append(rows, hint("Processing may take a few minutes. Track each destination in Library → Post results."));
    if (!workspace.previewOnly && youtubeCount) {
      append(rows, youtubeNotice(scheduled));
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
    button("review").classList.remove("busy");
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
  button("publish").classList.add("busy");
  const {id} = confirmed;
  try {
    await api("distribute",confirmed);
    dialog("confirmation").close();
    setDraft();
    byId<HTMLSelectElement>("job-filter").value = "";
    libraryView(true);
    showScreen("library");
    void celebrate(frame(id));
    toast("Request accepted. Watch each result here.");
    await refreshResults().catch(report);
  } catch (e) {
    message("publish-error", problem(e));
  } finally {
    button("publish").classList.remove("busy");
    button("publish").disabled = close.disabled = false;
  }
};

let connecting = false;
async function startConnect(provider: PlatformKey) {
  if (connecting) return;
  if (transfer) return toast("Finish or cancel the upload before connecting an account.", true);
  connecting = true;
  if (provider === "x" && !await ask({title:"Connect to X?", yes:"Connect", body:"Profile lookup may use API credits. " + workspace.xCost})) {
    connecting = false;
    return;
  }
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
  const groups = [...new Set(Array.from(accounts.values(), x => x.group).filter(Boolean))].sort();
  const answer = await ask(mode === "group" ? {
    title:"Group " + a.handle, yes:"Save group", body:"Groups help you find the right accounts fast. Leave it empty to remove the group.",
    field:{label:"Group name", value:a.group, placeholder:"Podcast clips", choices:groups.slice(0, 6)},
  } : {
    title:"Disconnect " + a.handle + "?", yes:"Disconnect", no:"Keep it", danger:true, body:"This also cancels its pending posts. You can connect it again later.",
  });
  if (answer === null) return;
  const group = mode === "group" ? answer : undefined;
  const result = await api<{ok:boolean;revoked?:boolean}>("account",{id:a.id, action:mode, group});
  if (result.revoked === false) {
    toast("Disconnected here. The provider may retain access for other accounts. Manage app permissions on the network.");
  }
  await refresh();
  if (result.revoked !== false) toast(mode === "disconnect" ? a.handle + " disconnected." : group ? a.handle + " moved to " + group + "." : a.handle + " removed from its group.");
}

function accountsChanged() {
  accountIndex = indexAccounts(workspace);
  accounts.clear();
  for (const {account} of accountIndex) accounts.set(account.id,account);
  const count = accounts.size;
  syncSelection = undefined;
  invalid.add("accounts");
  invalid.add("upload");
  const broken = Array.from(accounts.values()).filter(a => a.status === "needs_reconnect").length;
  byId("account-count").textContent = !count ? "Start with one account" : count + (count === 1 ? " account" : " accounts") + (broken ? ` · ${broken} ${broken === 1 ? "needs" : "need"} reconnecting` : "");
  button("connect").textContent = button("add-another").textContent = count ? "+ Add another" : "+ Connect account";
  byId("first-account").hidden = !!count;
  for (const id of ["providers", "first-providers"]) {
    const container = byId(id);
    container.replaceChildren();
    for (const p of PLATFORMS) {
      const enabled = workspace.providers[p.key];
      const btn = action("", () => void startConnect(p.key), "provider");
      btn.disabled = !enabled;
      const info = el("span", "provider-info");
      const permission: Record<PlatformKey,string> = {
        youtube:"View your channel and upload videos", instagram:"Find eligible professional accounts and publish Reels",
        facebook:"Find Pages you manage and publish Page videos", tiktok:"Access creator details and send approved videos",
        x:"View your profile, upload media and create posts",
      };
      append(info, el("strong","",p.label),hint(enabled ? permission[p.key] : "Unconfigured"));
      append(btn, network(p.key, 38), info);
      if (enabled) append(btn, icon("arrow"));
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
    const open = action("", () => void openDraft(d.id).catch(report), "recent-clip");
    const info = el("span");
    append(info, el("strong", "", d.content.title || d.name), el("small", "", clock(Math.ceil(d.media.duration)) + " · " + ago(d.createdAt)));
    append(open, poster(d.id, 58), info);
    append(recents, open);
  }
  byId("recent").hidden = !!current || !!transfer || !workspace.drafts.length;
  drawActive();
}

function usageChanged() {
  invalid.add("analytics");
  const {published,pending} = workspace.usage;
  byId("usage").textContent = `${published} published · ${pending} pending`;
  byId("usage").parentElement!.classList.toggle("busy", !!pending);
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
for (const b of all("[data-refresh]")) b.onclick = () => {
  b.classList.add("busy");
  // Let a fast refresh finish one visible turn.
  void Promise.all([refresh().catch(report), new Promise(done => setTimeout(done, 500))]).finally(() => b.classList.remove("busy"));
};
paletteSource(() => [
  {label: "New upload", icon: "plus", run: () => void openDraft().catch(report)},
  {label: "Connect an account", icon: "link", run: () => { showScreen("accounts"); message("connect-error"); dialog("link").showModal(); }},
  {label: "Post results", icon: "layers", run: () => { libraryView(true); showScreen("library"); }},
  {label: "Settings and sign out", icon: "accounts", run: () => dialog("profile").showModal()},
  ...(workspace?.drafts ?? []).map(d => ({label: d.content.title || d.name, icon: "play" as const, group: "Clips", run: () => void openDraft(d.id).catch(report)})),
]);
// Space and K play the clip on the stage, like every editor.
document.addEventListener("keydown", e => {
  if ((e.key !== " " && e.key !== "k") || e.metaKey || e.ctrlKey || e.target !== document.body) return;
  if (currentScreen() !== "upload" || !current || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  stage.toggle();
});
for (const b of all("[data-more-jobs]")) b.onclick = () => loadMore(true).catch(report);
button("more-clips").onclick = () => loadMore(false).catch(report);
button("connect").onclick = () => { message("connect-error"); dialog("link").showModal(); };
for (const btn of all("[data-profile]")) btn.onclick = () => dialog("profile").showModal();
for (const btn of all("[data-close]")) btn.onclick = () => btn.closest("dialog")?.close();
// Clicking the backdrop closes a dialog. Escape already does.
for (const id of ["profile", "link"]) dialog(id).addEventListener("click", e => { if (e.target === dialog(id)) dialog(id).close(); });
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
