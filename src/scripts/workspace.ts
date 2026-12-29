import type { Account, Workspace } from "../lib/contracts";
import { getPlatform, PLATFORMS, type PlatformKey } from "../lib/platforms";
import { iconMarkup, networkMarkup, type IconName } from "./icons";

export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const dateTime = new Intl.DateTimeFormat(undefined, {dateStyle:"medium",timeStyle:"short",timeZone:zone});
const relative = new Intl.RelativeTimeFormat(undefined, {numeric:"auto", style:"short"});
const collator = new Intl.Collator(undefined, {numeric:true});
export function timestamp(ms: number) {
  return dateTime.format(ms) + " " + zone;
}

// "in 5 hr" or "2 days ago". Always paired with the exact time in a title.
export function ago(ms: number) {
  const minutes = Math.round((ms - Date.now()) / 60000);
  if (!minutes) return "just now";
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}
export function when(ms: number, css = "") {
  const node = el("time", css, ago(ms));
  node.dateTime = new Date(ms).toISOString();
  node.title = timestamp(ms);
  return node;
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

export function bytes(n: number) {
  return n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + " MB";
}

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function byId<T extends Node = HTMLElement>(id: string) {
  return document.getElementById(id) as Node as T;
}
// The Worker HTMLRewriter types also declare HTMLElement.append.
// Use the unambiguous DOM method to keep both browser and Worker code strict.
export function append(parent: Node, ...children: (Node | string)[]) {
  for (const child of children) parent.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
}
export function all<T extends HTMLElement = HTMLElement>(sel: string) {
  return Array.from(document.querySelectorAll<T>(sel));
}

// Provider-supplied text is never interpolated into HTML.
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = "", value?: string) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (value) node.textContent = value;
  return node;
}

export function hint(value: string) {
  return el("p", "hint", value);
}

// Icon paths are constants from icons.ts, never provider text.
export function icon(name: IconName, size = 18) {
  const holder = el("span", "contents");
  holder.innerHTML = iconMarkup(name, size);
  return holder;
}
export function network(key: string, size = 22) {
  const tile = el("span", "net");
  tile.dataset.net = key;
  tile.style.setProperty("--s", size + "px");
  tile.title = getPlatform(key)?.label ?? key;
  tile.innerHTML = networkMarkup(key, Math.round(size * 0.56));
  return tile;
}

export function action(label: string, run: () => void, css = "chip") {
  const button = el("button", css, label);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

export function select(name: string, choices: [string, string][], current = "") {
  const picker = el("select", "field");
  picker.setAttribute("aria-label", name);
  for (const [v, label] of choices) picker.add(new Option(label, v));
  picker.value = current;
  return picker;
}

// Slide the thumb of a segmented control under its active child.
export function slide(track: HTMLElement) {
  const thumb = track.querySelector<HTMLElement>(".segs-thumb") ?? el("span", "segs-thumb");
  if (!thumb.isConnected) append(track, thumb);
  const active = track.querySelector<HTMLElement>(".seg.active");
  thumb.style.opacity = active ? "1" : "0";
  if (!active || !active.offsetWidth) return;
  thumb.style.width = active.offsetWidth + "px";
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
}
const tracks = new ResizeObserver(entries => { for (const e of entries) slide(e.target as HTMLElement); });
export function track(node: HTMLElement) {
  tracks.observe(node);
  return node;
}

// Show a short <select> as a segmented control. The select stays the source of
// truth and keeps keyboard, screen reader and form validation behavior.
export function segmented(picker: HTMLSelectElement, icons: Partial<Record<string, IconName>> = {}) {
  const box = el("span", "segs");
  append(box, picker);
  const parts = Array.from(picker.options).filter(o => o.value).map(option => {
    const part = el("span", "seg");
    part.setAttribute("aria-hidden", "true");
    const name = icons[option.value];
    if (name) append(part, icon(name, 15));
    append(part, option.text);
    part.onclick = event => {
      event.preventDefault();
      if (option.disabled || picker.disabled || picker.value === option.value) return;
      picker.value = option.value;
      picker.dispatchEvent(new Event("input", {bubbles:true}));
      picker.dispatchEvent(new Event("change", {bubbles:true}));
    };
    append(box, part);
    return {part, option};
  });
  const sync = () => {
    for (const {part, option} of parts) {
      part.classList.toggle("active", option.value === picker.value);
      part.classList.toggle("off", option.disabled);
    }
    slide(box);
  };
  picker.addEventListener("input", sync);
  picker.addEventListener("sync", sync);
  sync();
  return track(box);
}
export function message(id: string, value = "") {
  const box = byId(id);
  box.hidden = !value;
  box.textContent = value;
}

export function problem(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong. Please try again.";
}

export function toast(value: string, error = false) {
  const stack = document.querySelector("[data-toasts]")!;
  const item = el("div", error ? "toast err" : "toast");
  const mark = el("span", "toast-mark");
  mark.innerHTML = iconMarkup(error ? "alert" : "check", 14);
  append(item, mark, el("span", "", value));
  append(stack, item);
  while (stack.childElementCount > 3) stack.firstElementChild!.remove();
  window.setTimeout(() => {
    item.classList.add("leaving");
    window.setTimeout(() => item.remove(), 220);
  }, 5300);
}

export function report(e: unknown) {
  toast(problem(e), true);
}

export async function api<T = {ok: true}>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/" + path, {
    cache: "no-store", signal,
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (res.status === 401 || res.redirected) throw new Error("Session expired. Sign in again to continue.");
  const data = await res.json().catch(() => null) as { error?: string } | null;
  if (!res.ok || !data) throw new Error(data?.error || "Request failed. Check your connection and try again.");
  return data as T;
}

export function identity(a: Account, detail = [getPlatform(a.provider)?.label, a.group].filter(Boolean).join(" · ")) {
  const row = el("div", "who");
  const avatar = el("span", "avatar");
  append(avatar, el("span", "avatar-face", a.handle.replace(/^@/, "").slice(0, 1) || "?"));
  if (a.avatar?.startsWith("https://")) {
    const image = el("img");
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => image.remove();
    image.src = a.avatar;
    append(avatar, image);
  }
  append(avatar, network(a.provider, 18));
  const info = el("div", "who-text");
  const name = el("strong", "", a.handle);
  name.title = a.handle;
  append(info, name, hint(detail));
  append(row, avatar, info);
  return row;
}

type Browser = {
  choose?: (account: Account) => void;
  selected: Set<string>;
  connect: (p: PlatformKey) => void;
  change: (a: Account, mode: "disconnect" | "group") => void;
};

// Both account views share one sorted, normalized index per server response.
export function indexAccounts(data: Workspace) {
  return data.accounts.filter(a => a.status !== "disconnected")
    .sort((a,b) => collator.compare(a.handle, b.handle) || collator.compare(a.provider, b.provider))
    .map(account => ({account, handle:account.handle.toLowerCase()}));
}

export function searchBox(input: HTMLInputElement) {
  const box = el("label", "search-box");
  append(box, icon("search", 17), input);
  return box;
}

export function accountBrowser(id: string, data: Workspace, accounts: ReturnType<typeof indexAccounts>, options: Browser) {
  const root = byId(id);
  const picker = !!options.choose;
  root.replaceChildren();
  if (!accounts.length) {
    if (picker) append(root, el("p", "cast-empty", "No connected accounts yet."));
    return;
  }
  const bar = el("div", "account-filters");
  const search = el("input", "field");
  search.type = "search";
  search.placeholder = "Search handles…";
  search.setAttribute("aria-label", "Search handles");
  const provider = select("Network", [["", "All networks"], ...PLATFORMS.map((p): [string,string] => [p.key,p.label])]);
  const group = select("Group", [["", "All groups"]]);
  for (const value of [...new Set(accounts.map(a => a.account.group).filter(Boolean))].sort()) group.add(new Option(value, value));

  // Network tabs drive the select above, which stays for keyboards and readers.
  const tabs = el("span", "net-tabs");
  append(tabs, provider);
  const tabList = ["", ...PLATFORMS.map(p => p.key)].map(key => {
    const count = key ? accounts.filter(a => a.account.provider === key).length : accounts.length;
    const tab = el("span", "net-tab");
    tab.setAttribute("aria-hidden", "true");
    tab.title = key ? getPlatform(key)!.label : "All networks";
    append(tab, key ? network(key, 20) : "All", el("small", "", String(count)));
    tab.classList.toggle("none", !count);
    tab.onclick = event => {
      event.preventDefault();
      if (!count) return;
      provider.value = provider.value === key ? "" : key;
      provider.dispatchEvent(new Event("input", {bubbles:true}));
    };
    append(tabs, tab);
    return {tab, key};
  });

  const list = el("div", picker ? "picker-list" : "account-list");
  const controls = el("div", "pager");
  append(bar, tabs, searchBox(search), group);
  append(root, bar, list, controls);
  let page = 0;
  const size = picker ? 12 : 24;
  const visible = new Map<string, HTMLButtonElement>();
  function syncSelection() {
    for (const [id, row] of visible) {
      const on = options.selected.has(id);
      row.classList.toggle("on", on);
      row.setAttribute("aria-pressed", String(on));
      row.disabled = !on && row.dataset.unavailable === "true";
    }
  }
  function draw() {
    const q = search.value.trim().toLowerCase();
    const only = provider.value;
    const name = group.value;
    for (const {tab, key} of tabList) tab.classList.toggle("active", key === only);
    group.classList.toggle("set", !!name);
    const filtered = accounts.filter(({account, handle}) =>
      (!only || account.provider === only) &&
      (!name || account.group === name) && handle.includes(q)
    );
    const offset = page * size;
    const fragment = document.createDocumentFragment();
    visible.clear();
    for (const {account} of filtered.slice(offset, offset + size)) {
      const active = account.status === "active";
      const available = data.providers[account.provider];
      if (picker) {
        const row = action("", () => options.choose?.(account), "dest");
        visible.set(account.id, row);
        row.dataset.unavailable = String(!active || !available);
        append(row, identity(account, !available ? "Network not set up yet" : !active ? "Needs reconnect" : undefined));
        const mark = el("span", "tick");
        append(mark, icon("check", 14));
        append(row, mark);
        append(fragment, row);
      } else {
        const card = el("article", "account");
        const tag = action("", () => options.change(account, "group"), "group-tag");
        tag.title = "Change group";
        tag.setAttribute("aria-label", account.group ? "Group: " + account.group + ". Change group" : "Add " + account.handle + " to a group");
        append(tag, icon("tag", 14), el("span", "", account.group || "Add group"));
        tag.classList.toggle("unset", !account.group);
        const state = el("span", "status " + (active && available ? "t-ok" : "t-warn"));
        append(state, icon(active && available ? "check" : "alert", 14), !available ? "Unconfigured" : active ? "Connected" : "Needs reconnect");
        const actions = el("div", "account-actions");
        if (available) append(actions, action("Reconnect", () => options.connect(account.provider), active ? "btn btn-text" : "btn btn-quiet"));
        append(actions, action("Disconnect", () => options.change(account, "disconnect"), "btn btn-text"));
        append(card, identity(account, getPlatform(account.provider)?.label), tag, state, actions);
        append(fragment, card);
      }
    }
    if (!filtered.length) append(fragment, el("p", "cast-empty", "No accounts match these filters."));
    syncSelection();
    list.replaceChildren(fragment);
    controls.replaceChildren();
    const turn = (label: string, name: IconName, by: number, off: boolean) => {
      const button = action("", () => { page += by; draw(); }, "btn-icon");
      button.setAttribute("aria-label", label);
      append(button, icon(name));
      button.disabled = off;
      return button;
    };
    const many = filtered.length > size;
    controls.hidden = !many;
    if (many) append(controls, turn("Previous", "left", -1, !page),
      hint(`${offset+1}–${Math.min(filtered.length, offset+size)} of ${filtered.length}`),
      turn("Next", "right", 1, offset + size >= filtered.length));
    list.scrollTop = 0;
  }
  bar.addEventListener("input", () => { page = 0; draw(); });
  draw();
  return syncSelection;
}
