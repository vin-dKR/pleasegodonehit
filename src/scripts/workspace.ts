import type { Account, Workspace } from "../lib/contracts";
import { getPlatform, PLATFORMS, type PlatformKey } from "../lib/platforms";

export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const dateTime = new Intl.DateTimeFormat(undefined, {dateStyle:"medium",timeStyle:"short",timeZone:zone});
const collator = new Intl.Collator(undefined, {numeric:true});
export function timestamp(ms: number) {
  return dateTime.format(ms) + " " + zone;
}

export function bytes(n: number) {
  return n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(2) + " MB";
}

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

export function message(id: string, value = "") {
  const box = byId(id);
  box.hidden = !value;
  box.textContent = value;
}

export function problem(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong. Please try again.";
}

export function toast(value: string, error = false) {
  const item = el("div", error ? "toast err" : "toast", value);
  append(document.querySelector("[data-toasts]")!, item);
  window.setTimeout(() => item.remove(), 5500);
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

export function badge(key: PlatformKey) {
  const p = getPlatform(key)!;
  const b = el("span", "network", p.initial);
  b.style.background = p.color;
  b.title = p.label;
  return b;
}

export function identity(a: Account) {
  const row = el("div", "flex min-w-0 flex-1 items-center gap-2");
  const avatar = el("span", "relative shrink-0");
  append(avatar, badge(a.provider));
  if (a.avatar?.startsWith("https://")) {
    const image = el("img", "absolute inset-0 size-9 rounded-[10px] object-cover");
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => image.remove();
    image.src = a.avatar;
    append(avatar, image);
  }
  const info = el("div", "min-w-0");
  append(info, el("strong", "block", a.handle), hint([getPlatform(a.provider)?.label, a.group].filter(Boolean).join(" · ")));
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

export function accountBrowser(id: string, data: Workspace, accounts: ReturnType<typeof indexAccounts>, options: Browser) {
  const root = byId(id);
  const picker = !!options.choose;
  root.replaceChildren();
  if (!accounts.length) {
    if (picker) append(root, el("p", "empty mt-4 text-sm text-muted", "No connected accounts yet."));
    return;
  }
  const bar = el("div", "account-filters mt-4");
  const search = el("input", "field");
  search.type = "search";
  search.placeholder = "Search handles…";
  search.setAttribute("aria-label", "Search handles");
  const provider = select("Network", [["", "All networks"], ...PLATFORMS.map((p): [string,string] => [p.key,p.label])]);
  const group = select("Group", [["", "All groups"]]);
  for (const value of [...new Set(accounts.map(a => a.account.group).filter(Boolean))].sort()) group.add(new Option(value, value));
  const list = el("div", picker ? "picker-list" : "account-grid");
  const controls = el("div", "dash-row mt-3");
  append(bar, search, provider, group);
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
    const network = provider.value;
    const name = group.value;
    const filtered = accounts.filter(({account, handle}) =>
      (!network || account.provider === network) &&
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
        append(row, identity(account));
        if (!available || !active) append(row, hint(!available ? "Unconfigured" : "Reconnect"));
        append(row, el("span", "check shrink-0", "✓"));
        append(fragment, row);
      } else {
        const card = el("article", "lift dash-card");
        const controls = el("div", "flex flex-wrap gap-2");
        append(controls, action("Group", () => options.change(account, "group")));
        if (available) append(controls, action("Reconnect", () => options.connect(account.provider)));
        append(controls, action("Disconnect", () => options.change(account, "disconnect")));
        append(card, identity(account), el("p", active && available ? "my-3 text-ok" : "my-3 text-warn",
          !available ? "Unconfigured" : active ? "Connected" : "Needs reconnect"), controls);
        append(fragment, card);
      }
    }
    if (!filtered.length) append(fragment, hint("No accounts match these filters."));
    syncSelection();
    list.replaceChildren(fragment);
    controls.replaceChildren();
    const prev = action("Previous", () => { page--; draw(); });
    const next = action("Next", () => { page++; draw(); });
    prev.disabled = !page;
    next.disabled = offset + size >= filtered.length;
    if (filtered.length > size) append(controls, prev);
    if (filtered.length) append(controls, hint(`${offset+1}–${Math.min(filtered.length, offset+size)} of ${filtered.length}`));
    if (filtered.length > size) append(controls, next);
    list.scrollTop = 0;
  }
  bar.addEventListener("input", () => { page = 0; draw(); });
  draw();
  return syncSelection;
}
