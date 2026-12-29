import type { Account, Creator, Draft, Options, Workspace } from "../lib/contracts";
import type { IconName } from "./icons";
import { append, action, api, el, hint, icon, identity, problem, segmented, select } from "./workspace";

const labels: Record<string, string> = {
  private: "Private", public: "Public", unlisted: "Unlisted", account: "Your X account’s visibility",
  draft: "Draft · finish in TikTok", SELF_ONLY: "Only me", PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers",
};
type CheckKey = "comments" | "duet" | "stitch" | "ownBrand" | "branded" | "synthetic" | "consent";
const interactions: [CheckKey, string][] = [["comments", "Comments"], ["duet", "Duet"], ["stitch", "Stitch"]];

function field(label: string, control: Node, extra?: Node) {
  const wrapper = el("label", "field-label");
  const top = el("span", "field-top");
  append(top, el("span", "", label));
  if (extra) append(top, extra);
  append(wrapper, top, control);
  return wrapper;
}

// A question and its short answer on one line.
function question(label: string, control: Node) {
  const wrapper = el("label", "question");
  append(wrapper, el("span", "", label), control);
  return wrapper;
}

type Measure = (text: string) => number;
const characters: Measure = text => text.length;
const utf8: Measure = text => new TextEncoder().encode(text).length;
// Same weighting the server applies to X posts.
const weighted: Measure = text => Array.from(text).reduce((n, c) => n + (c.codePointAt(0)! > 4351 ? 2 : 1), 0);

function counter(input: HTMLInputElement | HTMLTextAreaElement, limit: number, measure: Measure) {
  const node = el("span", "counter");
  node.setAttribute("aria-hidden", "true");
  const update = () => {
    const used = measure(input.value);
    node.textContent = used > limit * 0.8 ? String(limit - used) : String(used);
    node.title = `${used.toLocaleString()} of ${limit.toLocaleString()}`;
    node.style.setProperty("--p", String(Math.min(1, used / limit)));
    node.classList.toggle("near", used > limit * 0.9 && used <= limit);
    node.classList.toggle("over", used > limit);
  };
  input.addEventListener("input", update);
  update();
  return node;
}

function link(title: string, href: string) {
  const a = el("a", "link", title);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function caption(options: Options, name: string, limit: number, {hard = true, measure = characters} = {}) {
  const input = el("textarea", "field");
  input.rows = 3;
  if (hard) input.maxLength = limit;
  input.dataset.caption = "";
  input.value = options.caption;
  input.oninput = () => options.caption = input.value;
  return field(name, input, counter(input, limit, measure));
}

function checkbox(label: string, checked: boolean, change: (on: boolean) => void, required = false) {
  const wrapper = el("label", "check");
  const input = el("input");
  input.type = "checkbox";
  input.required = required;
  input.checked = checked;
  input.oninput = () => change(input.checked);
  append(wrapper, input, el("span", "", label));
  return { wrapper, input };
}

function consent(options: Options, label: string) {
  return checkbox(label, !!options.consent, yes => options.consent = yes, true).wrapper;
}

function privacy(options: Options, choices: string[]) {
  const picker = select("Visibility", [["", "Choose visibility…"], ...choices.map((v): [string, string] => [v, labels[v] || v])], options.privacy);
  picker.required = true;
  picker.oninput = () => options.privacy = picker.value;
  return picker;
}
const eyes: Partial<Record<string, IconName>> = {private: "cancel", SELF_ONLY: "cancel", unlisted: "link"};

export function youtubeNotice(schedule: boolean) {
  const label = schedule ? "Schedule" : "Publish";
  const notice = hint(`By clicking “${label}”, you certify that your upload complies with the `);
  const terms = matchMedia("(max-width: 767px)").matches ? "https://m.youtube.com/terms" : "https://www.youtube.com/t/terms";
  append(notice, link("YouTube Terms of Service", terms), ", including the ",
    link("YouTube Community Guidelines", "https://www.youtube.com/howyoutubeworks/policies/community-guidelines/"),
    ". Respect other people’s copyright and privacy rights.");
  return notice;
}

export function youtubeVisibilitySummary(targets: {options: Options}[]) {
  const counts = ["public", "unlisted", "private"].flatMap(value => {
    const count = targets.filter(t => t.options.privacy === value).length;
    return count ? [count + " " + labels[value]] : [];
  });
  return "Real YouTube " + (targets.length === 1 ? "upload" : "uploads") + " · " + counts.join(" · ");
}

function youtube(options: Options, root: HTMLElement, data: Workspace) {
  const title = el("input", "field");
  title.required = true;
  title.maxLength = 100;
  title.pattern = "[^<>]+";
  title.value = options.title || "";
  title.oninput = () => options.title = title.value;
  const picker = privacy(options, ["private", "unlisted", "public"]);
  title.placeholder = "What stops the scroll?";
  append(root, field("YouTube title", title, counter(title, 100, characters)),
    caption(options, "Description", 5000, {hard: false, measure: utf8}), field("Visibility", segmented(picker, eyes)));
  if (data.previewOnly) {
    append(root, hint("Preview only. Your choice is saved with this draft. Nothing is sent to YouTube."));
  } else if (data.youtubePrivate) {
    for (const option of picker.options) option.disabled = !!option.value && option.value !== "private";
    // A saved Public or Unlisted option shouldn't count as a valid selection
    // here. Keep the draft untouched until its creator explicitly chooses.
    if (picker.value !== "private") picker.value = "";
    picker.dispatchEvent(new Event("sync"));
    const warning = hint("Only private YouTube uploads are enabled. Choose Private to continue.");
    const update = () => warning.hidden = picker.value === "private";
    picker.addEventListener("input", update);
    update();
    append(root, warning);
  }
  const declarations = [
    ["madeForKids", "Is this video made for kids?"],
    ["synthetic", "Does this include realistic altered or synthetic content?"],
    ["paidPromotion", "Does this contain paid promotion?"],
  ] as const;
  const answers = el("div", "questions");
  for (const [key, label] of declarations) {
    const choice = select(label, [["", "Choose…"], ["true", "Yes"], ["false", "No"]], String(options[key] ?? ""));
    choice.required = true;
    choice.oninput = () => options[key] = choice.value ? choice.value === "true" : undefined;
    append(answers, question(label, segmented(choice)));
  }
  append(root, answers);
  append(root, hint("We won’t request subscriber notifications."));

}

function direct(root: HTMLElement, options: Options, creator: Creator, data: Workspace, draft: Draft) {
  append(root, hint(`Posting to ${creator.nickname || creator.username} · maximum ${creator.maxDuration} seconds`));
  if (draft.media.duration > creator.maxDuration) {
    append(root, el("p", "problem", "This clip is too long for this creator. Choose a shorter clip."));
    return;
  }
  const picker = privacy(options, creator.privacy);
  const privateOnly = data.tiktokPrivate;
  if (privateOnly) append(root, hint("Unaudited TikTok access requires a private account and Only me visibility."));
  append(root, caption(options, "TikTok title and hashtags", 2200), field("Visibility", segmented(picker, eyes)));
  const allowed = el("div", "check-row");
  for (const [key, label] of interactions) {
    const disabled = key === "comments" ? creator.commentDisabled : key === "duet" ? creator.duetDisabled : creator.stitchDisabled;
    if (disabled) options[key] = false;
    const {wrapper, input} = checkbox("Allow " + label.toLowerCase(), !!options[key], yes => options[key] = yes);
    input.disabled = disabled;
    append(allowed, wrapper);
  }
  append(root, allowed, checkbox("This video contains AI-generated content", !!options.synthetic, yes => options.synthetic = yes).wrapper);

  const commercial = el("div", "nested");
  const note = hint("");
  const terms = hint("");
  const brandedAllowed = (p: string) => ["MUTUAL_FOLLOW_FRIENDS", "PUBLIC_TO_EVERYONE"].includes(p);
  const own = checkbox("Your brand", !!options.ownBrand, yes => options.ownBrand = yes);
  const branded = checkbox("Branded content for a third party", !!options.branded, yes => options.branded = yes);
  const declaration = checkbox("This promotes me, a brand, product or service", !!options.ownBrand || !!options.branded, () => {});
  const check = checkbox("I agree and authorize this TikTok post.", !!options.consent, yes => options.consent = yes, true);
  const guidance = hint("Branded content requires Friends or Everyone visibility.");
  append(commercial, own.wrapper, branded.wrapper, guidance, note);
  function update() {
    const open = declaration.input.checked;
    commercial.hidden = !open;
    if (!open) {
      options.ownBrand = options.branded = own.input.checked = branded.input.checked = false;
    }
    branded.input.disabled = !options.branded && (privateOnly || (!!picker.value && !brandedAllowed(picker.value)));
    guidance.hidden = !(branded.input.disabled || options.branded);
    for (const opt of picker.options) {
      opt.disabled = !!opt.value && ((!!options.branded && !brandedAllowed(opt.value)) || (privateOnly && opt.value !== "SELF_ONLY"));
    }
    picker.dispatchEvent(new Event("sync"));
    const missing = open && !options.ownBrand && !options.branded;
    own.input.setCustomValidity(missing ? "Choose your brand, a third party, or both." : "");
    note.textContent = missing ? "Choose your brand, a third party, or both." :
      options.branded ? "Your video will be labeled as Paid partnership." : "Your video will be labeled as Promotional content.";
    terms.replaceChildren("By posting, you agree to TikTok’s ");
    if (options.branded) append(terms, link("Branded Content Policy", "https://www.tiktok.com/legal/page/global/bc-policy/en"), " and ");
    append(terms, link("Music Usage Confirmation", "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"), ".");
  }
  for (const input of [declaration.input, own.input, branded.input, picker]) {
    input.addEventListener("input", () => {
      options.consent = check.input.checked = false;
      update();
    });
  }
  append(root, declaration.wrapper, commercial, terms, check.wrapper);
  update();
  root.dataset.ready = "true";
}

function tiktok(options: Options, root: HTMLElement, data: Workspace, draft: Draft, account: Account) {
  const modes: [string, string][] = [["", "Choose delivery…"]];
  if (data.tiktokDirect) modes.push(["direct", "Direct Post"]);
  if (data.tiktokDraft) modes.push(["draft", "Send to TikTok inbox"]);
  const picker = select("TikTok delivery", modes, options.mode);
  picker.required = true;
  const controls = el("div", "stack");
  append(root, field("TikTok delivery", segmented(picker, {direct: "bolt", draft: "inbox"})), controls);
  let load = 0;
  async function showMode() {
    const generation = ++load;
    controls.replaceChildren();
    controls.dataset.ready = "false";
    if (picker.value === "draft") {
      append(controls, hint("Open your TikTok inbox to finish editing, set visibility and post. Only the video is delivered."),
        consent(options, "I authorize delivery of this clip to my TikTok inbox."));
      controls.dataset.ready = "true";
    } else if (picker.value === "direct") {
      append(controls, el("p", "hint loading-line", "Checking the creator’s current settings…"));
      try {
        const creator = await api<Creator>("creator?id=" + encodeURIComponent(account.id));
        if (generation !== load || !controls.isConnected) return;
        controls.replaceChildren();
        direct(controls, options, creator, data, draft);
        // Fetching creator settings never grants posting consent.
      } catch (e) {
        if (generation !== load) return;
        controls.replaceChildren(el("p", "problem", problem(e)), action("Check again", showMode));
      }
    }
  }
  picker.oninput = () => {
    const next: Options = picker.value === "draft" ? { mode: "draft", privacy: "draft", caption: "" } :
      { mode: picker.value === "direct" ? "direct" : undefined, privacy: "", caption: "" };
    for (const key of Object.keys(options) as (keyof Options)[]) delete options[key];
    Object.assign(options, next);
    void showMode();
  };
  void showMode();
}

export function renderOptions(account: Account | undefined, options: Options, data: Workspace, draft: Draft, remove: () => void) {
  const root = el("article", "panel post");
  const top = el("div", "row post-top");
  const state = el("span", "post-state");
  const close = action("", () => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return remove();
    root.classList.add("leaving");
    window.setTimeout(remove, 170);
  }, "btn-icon");
  close.setAttribute("aria-label", "Remove " + (account?.handle ?? "account"));
  close.title = "Remove";
  append(close, icon("close", 17));
  append(top, account ? identity(account) : hint("Missing account"), state, close);
  append(root, top);
  if (account) root.dataset.account = account.id;
  if (!account || account.status !== "active" || !data.providers[account.provider]) {
    append(root, el("p", "problem", "Reconnect this account or remove it before publishing."));
    root.dataset.ready = "false";
    return root;
  }
  switch (account.provider) {
    case "youtube": youtube(options, root, data); break;
    case "tiktok": tiktok(options, root, data, draft, account); break;
    case "x": {
      append(root, caption(options, "X post", 280, {hard: false, measure: weighted}), hint("Uses the visibility of your X account. No duplicate or substantially similar posts, including from other accounts."),
        checkbox("This clip was made with AI", !!options.synthetic, yes => options.synthetic = yes).wrapper,
        checkbox("This is a paid partnership", !!options.paidPromotion, yes => options.paidPromotion = yes).wrapper,
        hint("X API usage · " + data.xCost),
        checkbox("I approve this automated video post to my X account at the selected time and accept the stated usage costs.",
          !!options.consent && options.xCost === data.xCost,
          yes => {
            options.consent = yes;
            options.xCost = yes ? data.xCost : undefined;
          }, true).wrapper);
      break;
    }
    case "facebook": {
      const source = el("input", "field");
      source.value = options.crosspost ?? "";
      source.placeholder = "Leave empty for an original Reel";
      source.oninput = () => options.crosspost = source.value.trim() || undefined;
      const recent = data.jobs.filter(j => j.provider === "facebook" && j.status === "published"
        && j.draftId === draft.id && j.providerId);
      const choices = el("datalist");
      choices.id = "source-" + account.id;
      for (const job of recent) append(choices, new Option(job.handle, job.providerId!));
      source.setAttribute("list", choices.id);
      append(root, caption(options, "Facebook caption", 2200), hint("Public Page Reel. 9:16, 3 to 90 seconds."), choices,
        field("Crosspost a published Facebook video ID (optional)", source),
        hint("Use an original Facebook video ID from this clip’s results. The Pages must allow crossposting."));
      break;
    }
    case "instagram":
      append(root, caption(options, "Instagram caption", 2200), hint("Public Reel, shown in the Reels tab only. Creator or Business account, 3 to 900 seconds, up to 300 MB."));
      break;
  }
  return root;
}

export function reviewRow(account: Account, o: Options, data: Workspace) {
  const root = el("article", "review-row");
  const top = el("div", "row");
  append(top, identity(account), el("strong", "visibility", labels[o.privacy] ?? o.privacy));
  append(root, top);
  if (o.title) append(root, el("strong", "review-title", o.title));
  if (o.mode !== "draft") append(root, el("p", o.caption ? "review-caption" : "review-caption none", o.caption || "No caption"));
  if (account.provider === "youtube") {
    append(root, hint([o.madeForKids ? "Made for kids" : "Not made for kids",
      o.synthetic ? "Altered or synthetic" : "No realistic alterations",
      o.paidPromotion ? "Paid promotion" : "No paid promotion"].join(" · ")));
  }
  if (o.mode === "direct") {
    const enabled = interactions.filter(([key]) => o[key]).map(([,label]) => label);
    append(root, hint((enabled.length ? enabled.join(", ") + " enabled" : "All interactions off") +
      (o.synthetic ? " · AI-generated" : "") + (o.branded ? " · Paid partnership" : o.ownBrand ? " · Promotional content" : "")));
    const terms = hint("By posting, you agree to TikTok’s ");
    if (o.branded) append(terms, link("Branded Content Policy", "https://www.tiktok.com/legal/page/global/bc-policy/en"), " and ");
    append(terms, link("Music Usage Confirmation", "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"), ". TikTok may take a few minutes to show your post.");
    append(root, terms);
  }
  if (o.crosspost) append(root, hint("Crosspost of Facebook video " + o.crosspost));
  if (account.provider === "x") append(root, hint("Automated X post · " + data.xCost + (o.synthetic ? " · Made with AI" : "") + (o.paidPromotion ? " · Paid partnership" : "")));
  return root;
}
