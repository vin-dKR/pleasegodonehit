import { expect, test, type Page } from "@playwright/test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { Content, Draft, Workspace } from "../src/lib/contracts";
import { PLATFORMS } from "../src/lib/platforms";
import { connect } from "../src/lib/accounts";
import { runDistribution, saveDraft } from "../src/lib/distribute";
import { dispatch } from "../src/lib/outbox";
import { workspace, results, getDraft } from "../src/lib/workspace";
import { consume } from "../worker/consume";
import { database } from "./d1";

// A throwaway static Astro project renders the actual UI with a fixture
// identity. Production middleware and bindings are never changed or included.
let root: string;
test.beforeAll(() => {
  mkdirSync(".astro", {recursive: true});
  root = mkdtempSync(resolve(".astro", "ui-"));
  for (const path of ["assets", "components", "layouts", "styles", "scripts", "lib/platforms.ts", "pages/dashboard.astro", "pages/index.astro", "pages/setup.astro", "pages/privacy.astro", "pages/404.astro"]) {
    cpSync("src/" + path, root + "/src/" + path, {recursive: true});
  }
  cpSync("src/pages/dashboard.astro", root + "/src/pages/embedded.astro");
  const initial = fixture();
  initial.previewOnly = true;
  initial.drafts = [clip("small"),{...clip("large"),summary:true},clip("last")];
  initial.drafts[0]!.content.title = "My clip </script>";
  initial.before = "123:older";
  initial.jobsBefore = "100:older";
  writeFileSync(root + "/src/middleware.ts", `export function onRequest({locals,url}, next) {
    locals.user = {email:"creator@example.test"};
    if (url.pathname.startsWith("/embedded")) locals.initialWorkspace = ${JSON.stringify(initial)};
    return next();
  }`);
  writeFileSync(root + "/astro.config.mjs", `import tailwind from "@tailwindcss/vite";
    export default {vite: {plugins: [tailwind()]}};`);
  execFileSync(process.execPath, [resolve("node_modules/astro/astro.js"), "build"], {
    cwd: root, env: {...process.env, ASTRO_TELEMETRY_DISABLED:"1"},
  });
});
test.afterAll(() => { if (root) rmSync(root, {recursive: true, force: true}); });
if (existsSync("/Applications/Google Chrome.app")) test.use({channel:"chrome"});

const origin = "https://fixture.test";
function fixture(): Workspace {
  return {
    email:"creator@example.test", theme:"dark",
    accounts: PLATFORMS.flatMap(({key}) => Array.from({length:100}, (_, i) => ({
      id:key + i, provider:key, handle:"@" + key + (i+1), avatar:null,
      group:i % 2 ? "Podcast":"Personal", status:"active" as const,
    }))),
    drafts:[], jobs:[],
    providers:{youtube:true, instagram:true, facebook:true, tiktok:true, x:true},
    storage:true, usage:{published:0,pending:0,drafts:0,bytes:0},
    quota:{remaining:100,reset:Date.now()+60000}, xCost:"fixture charge",
    youtubePrivate:false, tiktokPrivate:false, tiktokDraft:true, tiktokDirect:true,
    before:null, jobsBefore:null,
  };
}
function clip(id:string):Draft {
  return {id,name:id+".mp4",revision:1,bytes:100,content:{title:id},
    media:{width:1080,height:1920,duration:12}, createdAt:Date.now()};
}

async function mount(page: Page, ws: Workspace, embedded=false) {
  const requests: {id:string; revision:number; key:string; content: Content; review?: boolean}[] = [];
  const errors: string[] = [];
  const changes: {action:string; id:string}[] = [];
  const reads: string[] = [];
  page.on("request", req => {
    const url = new URL(req.url());
    if (req.method() === "GET" && url.pathname.startsWith("/api/") && url.pathname !== "/api/media") {
      reads.push(url.pathname + url.search);
    }
  });
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (embedded && path === "/dashboard") return route.fulfill({path:root + "/dist/embedded/index.html"});
    if (path === "/404") return route.fulfill({status:404,contentType:"text/html",path:root + "/dist/404.html"});
    if (["/","/dashboard","/setup","/privacy"].includes(path)) return route.fulfill({path:root + "/dist" + path + "/index.html"});
    if (path.startsWith("/_astro/")) return route.fulfill({path:root + "/dist" + path});
    if (path === "/api/workspace") {
      const {jobs,jobsBefore,usage,quota,drafts,before} = ws;
      switch (url.searchParams.get("scope")) {
        case "clips": return route.fulfill({json:{drafts,before}});
        case "results": return route.fulfill({json:{jobs,jobsBefore,usage,quota}});
        default: return route.fulfill({json:ws});
      }
    }
    if (path === "/api/creator") return route.fulfill({json:{
      username:"Creator Name", maxDuration:60, privacy:["SELF_ONLY","PUBLIC_TO_EVERYONE"],
      commentDisabled:false, duetDisabled:true, stitchDisabled:false,
    }});
    if (path === "/api/upload") {
      const data = req.postDataJSON();
      if (data.action === "start") return route.fulfill({json:{id:"new",bytes:32,partBytes:32}});
      if (data.action === "sign") return route.fulfill({json:{url:origin + "/put"}});
      if (data.action === "complete") {
        const draft: Draft = {id:"new",name:"launch.mp4",revision:1,bytes:32,content:{},
          media:{width:1080,height:1920,duration:12}, createdAt:Date.now()};
        ws.drafts.push(draft);
        ws.usage.drafts++;
        return route.fulfill({json:{ok:true}});
      }
    }
    if (path === "/put") return route.fulfill({headers:{etag:"f".repeat(32)},body:""});
    if (path === "/api/draft") {
      if (req.method() === "GET") {
        const draft = ws.drafts.find(d => d.id === url.searchParams.get("id"));
        return draft ? route.fulfill({json:draft}) : route.fulfill({status:404,json:{error:"Missing draft"}});
      }
      const {id,revision,content} = req.postDataJSON();
      const draft = ws.drafts.find(d => d.id === id)!;
      expect(revision).toBe(draft.revision);
      draft.content = content;
      return route.fulfill({json:{revision:++draft.revision}});
    }
    if (path === "/api/job") {
      const request = req.postDataJSON();
      changes.push(request);
      const job = ws.jobs.find(j => j.id === request.id)!;
      job.status = request.action === "cancel" ? "cancelled" : "queued";
      job.retryable = false;
      return route.fulfill({json:{ok:true}});
    }
    if (path === "/api/distribute") {
      const data = req.postDataJSON();
      requests.push(data);
      if (data.review) return route.fulfill({json:{ok:true}});
      ws.jobs.push({id:"job",draftId:data.id,provider:"youtube",title:"Launch",handle:"@youtube100",status:"queued",
        message:null,providerId:null,url:null,scheduledAt:Date.now(),updatedAt:Date.now(),retryable:false});
      return route.fulfill({json:{batchId:"batch"}});
    }
    return route.fulfill({status:404,body:""});
  });
  return {requests, errors, changes, reads};
}
async function upload(page: Page) {
  await page.locator("#video-file").setInputFiles({name:"launch.mp4",mimeType:"video/mp4",buffer:Buffer.alloc(32)});
  await expect(page.locator("#asset")).toBeVisible();
  await expect(page.locator("#preview")).toHaveAttribute("src","/api/media?id=new");
}
async function choose(page: Page, handle: string) {
  const picker = page.locator("#picker");
  await picker.getByRole("searchbox").fill(handle);
  await picker.locator("button.dest").filter({hasText:handle}).first().click();
}
async function approveRights(page: Page) {
  for (const field of ["rights","music","disclosures"]) await page.locator("#"+field).check();
}

for (const width of [1366, 390]) {
  test.describe("viewport " + width, () => {
    test.use({viewport:{width,height:844},reducedMotion:"reduce"});
    test("server-rendered data opens instantly, reuses clips and never publishes in preview", async ({page}) => {
      const ws = fixture();
      ws.drafts = [clip("small"),clip("large"),clip("last")];
      const {reads,requests,errors} = await mount(page,ws,true);
      await page.goto(origin+"/dashboard");
      await expect(page.locator("#selected")).toHaveText("0 SELECTED");
      await expect(page.locator("#clips video")).toHaveCount(0);
      await expect(page.locator("#connections article")).toHaveCount(0);
      await page.locator("#recents button").first().click();
      await expect(page.locator("#title")).toHaveValue("My clip </script>");
      await expect(page.locator("#preview")).toHaveAttribute("src","/api/media?id=small");
      const switched = await page.evaluate(() => {
        const times: number[] = [];
        const go = (screen:string) => {
          const start = performance.now();
          document.querySelector<HTMLButtonElement>('[data-nav="'+screen+'"]')!.click();
          // Include synchronous style and layout work. Network requests and
          // frame presentation are measured separately from this duration.
          const height = document.querySelector<HTMLElement>('[data-screen="'+screen+'"]')!.offsetHeight;
          if (!height) throw new Error("Screen did not open synchronously");
          times.push(performance.now()-start);
        };
        go("library");
        const player = document.querySelector("#clips video");
        for (let i = 0; i < 5; i++) {
          for (const key of ["accounts","analytics","calendar","upload","library"]) go(key);
        }
        return { retained: !!player && document.querySelector("#clips video") === player, times };
      });
      expect(switched.retained).toBe(true);
      const samples = switched.times.sort((a,b)=>a-b);
      console.log(`Dashboard at ${width}px · ${samples.length} switches · handler and layout median ${samples[13]!.toFixed(1)} ms · p95 ${samples[24]!.toFixed(1)} ms`);
      await page.locator("#library-search").fill("last");
      await page.locator("#clips article:visible button").click();
      await expect(page.locator("#title")).toHaveValue("last");
      await choose(page,"@instagram100");
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toContainText("Preview only");
      await expect(page.locator("#publish")).toBeHidden();
      await page.locator("#confirmation [data-close]").click();
      expect(requests.map(r => !!r.review)).toEqual([true]);
      expect(reads).toEqual([]);
      expect(errors).toEqual([]);
    });

    test("preview can save and review every YouTube visibility without publishing", async ({page}) => {
      const ws = fixture();
      ws.previewOnly = ws.youtubePrivate = true;
      const { requests, errors } = await mount(page, ws);
      await page.goto(origin + "/dashboard");
      await upload(page);
      await choose(page, "@youtube100");
      const fields = page.locator("#options");
      const picker = fields.getByRole("combobox", {name:"Visibility", exact:true});
      await expect(page.locator("#youtube-live")).toBeHidden();
      await expect(picker).toHaveValue("");
      await expect(fields).toContainText("Nothing is sent to YouTube");
      await fields.locator("input").first().fill("Launch");
      for (const select of (await fields.locator("select").all()).slice(1)) await select.selectOption("false");
      await approveRights(page);
      for (const label of ["Private", "Unlisted", "Public"]) {
        const value = label.toLowerCase();
        await expect(picker.locator('option[value="'+value+'"]')).toBeEnabled();
        await picker.selectOption(value);
        await page.locator("#review").click();
        await expect(page.locator("#confirmation")).toBeVisible();
        await expect(page.locator("#summary").getByText(label, {exact:true})).toBeVisible();
        await expect(page.locator("#publish")).toBeHidden();
        expect(requests.at(-1)?.content.targets[0]?.options.privacy).toBe(value);
        await page.locator("#confirmation [data-close]").click();
      }
      expect(requests.map(r => r.review)).toEqual([true, true, true]);
      await page.goto(origin + "/dashboard?draft=new");
      await expect(picker).toHaveValue("public");
      ws.previewOnly = false;
      ws.localYouTubeLive = true;
      await page.reload();
      await expect(page.locator("#youtube-live")).toBeVisible();
      await expect(fields).toContainText("Only private YouTube uploads are enabled");
      await expect(picker).toHaveValue("");
      await expect(picker.locator('option[value="public"]')).toBeDisabled();
      await expect(picker.locator('option[value="unlisted"]')).toBeDisabled();
      await expect(picker.locator('option[value="private"]')).toBeEnabled();
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toBeHidden();
      expect(requests).toHaveLength(3);
      await picker.selectOption("private");
      await page.locator('[data-timing="later"]').click();
      await page.locator("#scheduled").fill("2035-05-05T14:30");
      await page.locator("#review").click();
      await expect(page.locator("#confirmation-heading")).toHaveText("Schedule YouTube uploads?");
      await expect(page.locator("#live-visibility")).toHaveText("Real YouTube upload · 1 Private");
      await expect(page.locator("#summary")).toContainText("Start at");
      await expect(page.locator("#publish")).toHaveText("Schedule · 1 YouTube channel");
      expect(requests.at(-1)?.review).toBe(true);
      expect(requests.at(-1)?.content.targets[0]?.options.privacy).toBe("private");
      expect(errors).toEqual([]);
    });

    test("one clip reviews all three YouTube channels with their own visibility and quota count", async ({page}) => {
      const ws = fixture();
      ws.previewOnly = ws.youtubePrivate = true;
      const {requests, errors} = await mount(page, ws);
      await page.goto(origin + "/dashboard");
      await upload(page);
      const choices = [
        {handle:"@youtube98", id:"youtube97", privacy:"Private"},
        {handle:"@youtube99", id:"youtube98", privacy:"Unlisted"},
        {handle:"@youtube100", id:"youtube99", privacy:"Public"},
      ];
      for (const {handle, privacy} of choices) {
        await choose(page,handle);
        const card = page.locator("#options article").filter({hasText:handle});
        await card.locator("input").first().fill("Trailer for " + handle);
        await card.getByRole("combobox",{name:"Visibility", exact:true}).selectOption(privacy.toLowerCase());
        for (const field of (await card.locator("select").all()).slice(1)) await field.selectOption("false");
      }
      await expect(page.locator("#selected")).toHaveText("3 SELECTED");
      await expect(page.locator("#quota")).toContainText("3 channels need 3 upload calls");
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toBeVisible();
      await expect(page.locator("#summary")).toContainText("3 YouTube channels");
      await expect(page.locator("#summary article")).toHaveCount(3);
      for (const {handle, privacy} of choices) {
        await expect(page.locator("#summary article").filter({hasText:handle})).toContainText(privacy);
      }
      expect(requests).toHaveLength(1);
      expect(requests[0]?.review).toBe(true);
      expect(requests[0]?.content.targets.map(t => [t.id,t.options.privacy])).toEqual(
        choices.map(c => [c.id,c.privacy.toLowerCase()]));
      await expect(page.locator("#publish")).toBeHidden();
      await page.locator("#confirmation [data-close]").click();
      await page.reload();
      await expect(page.locator("#selected")).toHaveText("3 SELECTED");
      expect(errors).toEqual([]);
    });

    test("YouTube connect gives immediate feedback, sends one request and recovers from cancellation", async ({page}) => {
      const ws=fixture();
      ws.accounts=[];
      const {errors}=await mount(page,ws);
      let attempts=0;
      let release!:()=>void;
      const pending = new Promise<void>(resolve=>release=resolve);
      await page.route(origin+"/api/connect", async route=>{
        attempts++;
        expect(route.request().postDataJSON()).toEqual({provider:"youtube"});
        await pending;
        await route.fulfill({status:409,json:{error:"Connection cancelled."}});
      });
      await page.goto(origin+"/dashboard#accounts");
      await page.locator("#connect").click();
      const youtube = page.locator("#providers button").filter({hasText:"YouTube"});
      await youtube.evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click();});
      await expect(page.locator("#connect-status")).toHaveText("Opening YouTube…");
      await expect.poll(()=>attempts).toBe(1);
      release();
      await expect(page.locator("#connect-error")).toHaveText("Connection cancelled.");
      await expect(page.locator("#connect-status")).toBeHidden();
      await youtube.click();
      await expect.poll(()=>attempts).toBe(2);
      expect(errors).toEqual([]);
    });

    test("opening a compact draft is scoped, deduplicated and cannot overwrite a subsequent selection", async ({page}) => {
      const ws = fixture();
      ws.drafts = [clip("large"),clip("older")];
      const {reads,errors} = await mount(page,ws,true);
      let release!:() => void;
      const pending = new Promise<void>(resolve => release = resolve);
      await page.route(origin+"/api/draft?id=large", async route => {
        await pending;
        await route.fulfill({json:clip("large")});
      }, {times:1});
      await page.goto(origin+"/dashboard#library");
      const large = page.locator("#clips article").filter({hasText:"large"}).getByRole("button");
      await large.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
      await expect.poll(() => reads.length).toBe(1);
      await page.locator("#clips article").filter({hasText:"last"}).getByRole("button").click();
      release();
      await expect(page.locator("#title")).toHaveValue("last");
      await page.locator('[data-nav="library"]:visible').click();
      await large.click();
      await expect(page.locator("#title")).toHaveValue("large");
      await page.locator('[data-nav="library"]:visible').click();
      await page.locator("#more-clips").click();
      await expect(page.locator("#clips")).toContainText("older");
      await page.locator('[data-view="jobs"]').click();
      await page.locator("[data-more-jobs]:visible").click();
      await expect(page.locator("[data-more-jobs]:visible")).toHaveCount(0);
      await page.locator('[data-view="clips"]').click();
      await large.click();
      await expect(page.locator("#title")).toHaveValue("large");
      expect(reads).toEqual(["/api/draft?id=large","/api/draft?id=large",
        "/api/workspace?scope=clips&before=123%3Aolder","/api/workspace?scope=results&jobsBefore=100%3Aolder"]);
      expect(errors).toEqual([]);
    });

    test("new user, unavailable provider and empty screens", async ({page}, info) => {
      const ws = fixture();
      ws.accounts = [];
      ws.providers.x = false;
      ws.storage = false;
      const {errors} = await mount(page,ws);
      await page.goto(origin);
      await expect(page.locator('a[href="/auth/signup"]').first()).toBeVisible();
      await page.goto(origin + "/setup");
      await expect(page.getByRole("link",{name:"Try sign-in again"})).toHaveAttribute("href","/auth/login");
      await page.goto(origin + "/dashboard");
      await expect(page.locator("#dropzone")).toBeDisabled();
      await expect(page.getByText("No connected accounts yet.")).toBeVisible();
      await page.locator("#add-another").click();
      await expect(page.locator("#first-account")).toBeVisible();
      await expect(page.locator('[data-nav="accounts"]:visible')).toHaveAttribute("aria-current","page");
      await expect(page.locator('[data-screen="accounts"]')).toHaveCSS("opacity","1");
      await expect(page.locator("#first-providers button").filter({hasText:"Unconfigured"})).toBeDisabled();
      await page.screenshot({animations:"disabled",path:info.outputPath("accounts.png")});
      for (const [screen, id] of [["calendar","empty-calendar"],["library","empty-library"]]) {
        await page.locator(`[data-nav="${screen}"]:visible`).click();
        await expect(page.locator("#"+id)).toBeVisible();
      }
      expect(errors).toEqual([]);
    });

    test("select exact channel, persist through navigation, review and queue once", async ({page},info) => {
      const ws = fixture();
      ws.drafts.push({id:"previous",name:"old.mp4",revision:1,bytes:10,media:{width:1080,height:1920,duration:8},content:{},createdAt:Date.now()});
      const {requests, errors, reads} = await mount(page,ws);
      await page.goto(origin + "/dashboard");
      await expect(page.locator("#selected")).toHaveText("0 SELECTED");
      await expect(page.locator("#asset")).toBeHidden();
      await upload(page);
      await page.locator("#picker select").first().selectOption("youtube");
      await page.locator("#picker select").last().selectOption("Podcast");
      await choose(page,"@youtube100");
      await expect(page.locator("#selected")).toHaveText("1 SELECTED");
      const form = page.locator("#options");
      await form.locator("input").first().fill("Launch");
      await form.locator("textarea").fill("Watch the finale.");
      await form.locator("select").first().selectOption("private");
      for (const select of (await form.locator("select").all()).slice(1)) await select.selectOption("false");
      await approveRights(page);
      await page.locator("#save").click();
      await expect(page.locator("#save-state")).toHaveText(/Saved/);
      await page.goto(origin + "/dashboard?draft=new&notice=Connected#accounts");
      await page.locator('[data-nav="upload"]:visible').click();
      await expect(form.locator("textarea")).toHaveValue("Watch the finale.");
      await expect(page.locator("#rights")).not.toBeChecked();
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toBeVisible();
      await expect(page.locator("#confirmation")).toContainText("@youtube100");
      await expect(page.locator("#confirmation")).toContainText("copyright and privacy rights");
      await page.screenshot({animations:"disabled",path:info.outputPath("review.png")});
      // Simulate repeated clicks in one event loop turn before the HTTP response.
      await page.locator("#publish").evaluate(element => {
        (element as HTMLButtonElement).click();
        (element as HTMLButtonElement).click();
      });
      await expect(page.locator("#results")).toContainText("Queued");
      await expect(page.locator("#results")).not.toContainText("Published");
      expect(requests.map(r => !!r.review)).toEqual([true,false]);
      expect(requests[0]?.key).toBe(requests[1]?.key);
      expect(requests[1]?.id).toBe("new");
      expect(reads).toEqual(["/api/workspace", "/api/draft?id=new", "/api/workspace?draft=new", "/api/workspace?scope=results"]);
      expect(requests[1]?.content.targets.map(t => t.id)).toEqual(["youtube99"]);
      expect(errors).toEqual([]);
    });

    test("TikTok privacy, disclosure and explicit X consent", async ({page},info) => {
      const {errors,requests,reads} = await mount(page,fixture());
      await page.goto(origin+"/dashboard");
      await expect(page.locator("#dropzone")).toBeEnabled();
      await upload(page);
      await choose(page,"@tiktok100");
      const fields = page.locator("#options");
      await fields.locator("select").first().selectOption("direct");
      await expect(fields).toContainText("Creator Name");
      await expect(fields.locator("select").last()).toHaveValue("");
      await expect(fields.getByLabel("Allow duet")).toBeDisabled();
      await fields.locator("select").last().selectOption("SELF_ONLY");
      await fields.getByLabel(/This promotes/).check();
      await expect(fields.getByLabel(/Branded content for/)).toBeDisabled();
      await fields.getByLabel("Your brand").check();
      await expect(fields).toContainText("Promotional content");
      await choose(page,"@x100");
      await expect(fields).toContainText("fixture charge");
      await expect(fields.getByLabel(/automated video post/)).not.toBeChecked();
      await page.screenshot({animations:"disabled",path:info.outputPath("draft.png"),fullPage:true});
      await fields.getByLabel(/authorize this TikTok post/).check();
      await fields.getByLabel(/automated video post/).check();
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toContainText("Automated X post · fixture charge");
      expect(reads.filter(p => p.startsWith("/api/creator"))).toHaveLength(1);
      const x = requests[0]?.content.targets.find(t => t.id === "x99");
      expect(x?.options).toMatchObject({privacy:"account",consent:true,xCost:"fixture charge"});
      expect(errors).toEqual([]);
    });

    test("schedule three explicit destinations including a TikTok inbox draft", async ({page}) => {
      const {requests, errors} = await mount(page,fixture());
      await page.goto(origin+"/dashboard");
      await expect(page.locator("#dropzone")).toBeEnabled();
      await upload(page);
      await choose(page,"@instagram100");
      await choose(page,"@facebook100");
      await choose(page,"@tiktok100");
      const fields = page.locator("#options");
      await fields.locator("textarea").nth(0).fill("Instagram copy");
      await fields.locator("textarea").nth(1).fill("Facebook copy");
      await fields.locator("select").first().selectOption("draft");
      await fields.getByLabel(/authorize delivery/).check();
      await page.locator('[data-timing="later"]').click();
      await page.locator("#scheduled").fill("2035-05-05T14:30");
      await page.locator("#deadline").fill("2035-05-05T21:00");
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toContainText("Instagram copy");
      await expect(page.locator("#confirmation")).toContainText("Facebook copy");
      await expect(page.locator("#confirmation")).toContainText("finish in TikTok");
      await expect(page.locator("#publish")).toHaveText("Schedule · 3 destinations");
      await page.locator("#publish").click();
      await expect(page.locator("#results")).toBeVisible();
      const content = requests[1]!.content;
      expect(content.scheduledAt).toBeGreaterThan(0);
      expect(content.deadline!).toBeGreaterThan(content.scheduledAt!);
      expect(content.targets.map(t => t.id)).toEqual(["instagram99","facebook99","tiktok99"]);
      expect(content.targets.at(-1)!.options).toMatchObject({mode:"draft",privacy:"draft",caption:"",consent:true});
      expect(errors).toEqual([]);
    });

    test("results reconcile independently and only eligible jobs have actions", async ({page}) => {
      const ws = fixture();
      const sample = {draftId:"clip",provider:"youtube" as const,title:"My clip",handle:"@youtube100",
        message:null,providerId:null,url:null,scheduledAt:Date.now(),updatedAt:Date.now(),retryable:false};
      ws.jobs = [
        {...sample,id:"done",status:"published",providerId:"confirmed-id",url:"https://example.test/video"},
        {...sample,id:"failed",status:"failed",retryable:true},
        {...sample,id:"quota",status:"waiting_for_quota",message:"Choose a later time."},
        {...sample,id:"pending",status:"scheduled"},
        {...sample,id:"inbox",status:"awaiting_creator_action",provider:"tiktok"},
      ];
      const {changes, errors, reads} = await mount(page,ws);
      page.on("dialog", () => { throw new Error("Browser dialogs were replaced by the in-app one"); });
      await page.goto(origin+"/dashboard#library");
      await page.locator('[data-view="jobs"]').click();
      await expect(page.locator("#job-done")).toContainText("confirmed-id");
      await expect(page.locator("#job-done button")).toHaveCount(0);
      await expect(page.locator("#job-inbox")).toContainText("Awaiting creator action");
      for (const [id,label] of [["failed","Retry this post"],["quota","Defer until reset"],["pending","Cancel"]] as const) {
        const btn = page.locator("#job-"+id).getByRole("button",{name:label});
        // Dismissing the question must leave the job alone.
        await btn.click();
        await expect(page.locator("#ask")).toContainText("@youtube100");
        await page.locator("#ask-cancel").click();
        await expect(page.locator("#ask")).toBeHidden();
        await expect(btn).toHaveCount(1);
        await btn.click();
        await page.locator("#ask-confirm").click();
        await expect(btn).toHaveCount(0);
      }
      expect(reads).toEqual(["/api/workspace", ...Array(3).fill("/api/workspace?scope=results")]);
      expect(changes).toEqual([{id:"failed",action:"retry"},{id:"quota",action:"defer"},{id:"pending",action:"cancel"}]);
      await expect(page.locator("#job-done")).toContainText("Published");
      await expect(page.locator("#job-pending")).toContainText("Cancelled");
      expect(errors).toEqual([]);
    });

    test("visible controls, readiness and the app overlay follow the destination being edited", async ({page}) => {
      const {requests, errors} = await mount(page,fixture());
      await page.goto(origin+"/dashboard");
      await expect(page.locator("#dropzone")).toBeEnabled();
      await upload(page);
      await expect(page.locator("#mock")).toBeHidden();
      await choose(page,"@youtube100");
      await choose(page,"@instagram100");
      const card = page.locator("#options article").filter({hasText:"@youtube100"});
      await expect(card.locator(".post-state")).toHaveText("4 to fill in");
      await expect(page.locator("#lineup button")).toHaveCount(2);
      // Use the drawn segments, as a mouse or touch user does.
      await card.locator("input").first().fill("Wait for the ending");
      await card.locator(".seg").filter({hasText:/^Unlisted$/}).click();
      for (const row of await card.locator(".question").all()) await row.locator(".seg").filter({hasText:"No"}).click();
      await expect(card.getByRole("combobox",{name:"Visibility",exact:true})).toHaveValue("unlisted");
      await expect(card.locator(".post-state")).toHaveText("Ready");
      await expect(page.locator("#mock")).toContainText("Wait for the ending");
      await expect(page.locator("#ready-note")).toHaveText("3 checks to go.");
      await approveRights(page);
      await expect(page.locator("#review")).toHaveClass(/lit/);
      // A second original on the same network is flagged before review.
      await choose(page,"@instagram99");
      await expect(page.locator("#ready-note")).toHaveText("Pick one original for Instagram.");
      await expect(page.locator("#review")).not.toHaveClass(/lit/);
      await page.locator("#review").click();
      await expect(page.locator("#validation")).toContainText("Choose one original");
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
    });

    test("results group by clip, and account changes need an explicit yes", async ({page}) => {
      const ws = fixture();
      const sample = {provider:"youtube" as const,handle:"@youtube1",message:null,providerId:null,url:null,
        scheduledAt:Date.now(),updatedAt:Date.now(),retryable:false};
      ws.jobs = [
        {...sample,id:"a1",draftId:"a",title:"First clip",status:"published"},
        {...sample,id:"b1",draftId:"b",title:"Second clip",status:"failed"},
        {...sample,id:"a2",draftId:"a",title:"First clip",status:"queued",provider:"tiktok"},
      ];
      const {errors} = await mount(page,ws);
      const changes: object[] = [];
      await page.route(origin+"/api/account", route => {
        const body = route.request().postDataJSON();
        changes.push(body);
        const account = ws.accounts.find(a => a.id === body.id)!;
        if (body.action === "group") account.group = body.group;
        else account.status = "disconnected";
        return route.fulfill({json:{ok:true,revoked:true}});
      });
      await page.goto(origin+"/dashboard#library");
      await page.locator('[data-view="jobs"]').click();
      await expect(page.locator("#results section")).toHaveCount(2);
      await expect(page.locator("#results section").first().locator("article")).toHaveCount(2);
      await expect(page.locator("#results section").first()).toContainText("1 published");
      await page.locator("#job-filter").selectOption("failed");
      await expect(page.locator("#results article")).toHaveCount(1);

      await page.locator('[data-nav="accounts"]:visible').click();
      await page.locator("#connections").getByRole("searchbox").fill("@x100");
      const row = page.locator("#connections article");
      await row.getByRole("button",{name:/Change group/}).click();
      await page.keyboard.press("Escape");
      await expect(page.locator("#ask")).toBeHidden();
      expect(changes).toEqual([]);
      await row.getByRole("button",{name:/Change group/}).click();
      await page.locator("#ask-input").fill("Campaign A");
      await page.keyboard.press("Enter");
      await expect(page.locator("#connections")).toContainText("Campaign A");
      await page.locator("#connections").getByRole("searchbox").fill("@x100");
      await row.hover();
      await row.getByRole("button",{name:"Disconnect"}).click();
      await expect(page.locator("#ask")).toContainText("cancels its pending posts");
      await page.locator("#ask-confirm").click();
      await expect(page.locator("#account-count")).toContainText("499 accounts");
      expect(changes).toEqual([{id:"x99",action:"group",group:"Campaign A"},{id:"x99",action:"disconnect"}]);
      expect(errors).toEqual([]);
    });

    test("drop anywhere uploads one clip and the palette opens clips by name", async ({page}) => {
      const ws = fixture();
      ws.drafts = [clip("finale")];
      const {errors} = await mount(page,ws);
      await page.goto(origin+"/dashboard");
      await expect(page.locator("#dropzone")).toBeEnabled();
      const files = (count: number) => page.evaluateHandle(n => {
        const data = new DataTransfer();
        for (let i = 0; i < n; i++) data.items.add(new File([new Uint8Array(32)], "launch.mp4", {type:"video/mp4"}));
        return data;
      }, count);
      await page.dispatchEvent("body","dragenter",{dataTransfer:await files(2)});
      await expect(page.locator("#drop-veil")).toBeVisible();
      await page.dispatchEvent("body","drop",{dataTransfer:await files(2)});
      await expect(page.locator("#drop-veil")).toBeHidden();
      await expect(page.locator("[data-toasts]")).toContainText("Drop one clip at a time.");
      await expect(page.locator("#asset")).toBeHidden();
      await page.dispatchEvent("body","drop",{dataTransfer:await files(1)});
      await expect(page.locator("#preview")).toHaveAttribute("src","/api/media?id=new");
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("fina");
      await page.keyboard.press("Enter");
      await expect(page.locator("#title")).toHaveValue("finale");
      // Playing a library clip must not open its draft.
      await page.locator('[data-nav="library"]:visible').click();
      await page.locator("#clips article").first().getByRole("switch",{name:"Play clip"}).click();
      await expect(page.locator('[data-screen="library"]')).toBeVisible();
      expect(errors).toEqual([]);
    });

    test("suggested pricing shows the exact plans, never sells them and finds the right fit", async ({page}) => {
      const {errors} = await mount(page,fixture());
      await page.goto(origin);
      const plans = page.locator("#pricing [data-plan]");
      const shown = await plans.evaluateAll(cards => cards.map(card => [
        card.querySelector("h3")!.textContent, card.querySelector(".plan-price b")!.textContent,
        ...Array.from(card.querySelectorAll("dl > div"), row => row.querySelector("dd")!.textContent + " " + row.querySelector("dt")!.textContent),
        card.querySelectorAll(".flock i").length,
      ]));
      expect(shown).toEqual([
        ["Free", "$0", "2 connected accounts", "5 original clips a month", 2],
        ["Creator", "$12", "5 connected accounts", "60 original clips a month", 5],
        ["Clipper Pro", "$29", "15 connected accounts", "200 original clips a month", 15],
        ["Agency", "$79", "40 connected accounts", "600 original clips a month", 40],
      ]);
      await expect(page.locator("#pricing")).toContainText("Checkout isn’t open and plan limits aren’t active yet.");
      await expect(page.locator("#pricing")).toContainText("No rates are set");
      expect(await page.locator("body").innerText()).not.toMatch(/unlimited/i);
      // Only the free plan has an action. Nothing on a paid plan can be bought.
      for (const name of ["Creator","Clipper Pro","Agency"]) {
        const plan = page.locator(`[data-plan="${name}"]`);
        await expect(plan.locator("a, button")).toHaveCount(0);
        await expect(plan).toContainText("Not on sale yet");
      }
      await expect(page.locator('[data-plan="Free"] a')).toHaveAttribute("href","/auth/signup");

      const verdict = page.locator("[data-verdict]");
      await expect(verdict).toHaveText("Clipper Pro has room for that.");
      for (const [accounts, clips, name] of [
        [2,5,"Free"], [3,5,"Creator"], [5,60,"Creator"], [5,65,"Clipper Pro"], [15,200,"Clipper Pro"],
        [16,200,"Agency"], [1,205,"Agency"], [40,600,"Agency"],
      ] as const) {
        if (width < 640) {
          // Phones tap the smallest limit that covers the number.
          for (const [label, limits, need] of [[/Accounts you run/, [2,5,15,40], accounts], [/Original clips a month/, [5,60,200,600], clips]] as const) {
            await page.getByRole("group",{name:label}).getByText(String(limits.find(n => n >= need)),{exact:true}).click();
          }
        } else {
          await page.getByRole("slider",{name:/Accounts you run/}).fill(String(accounts));
          await page.getByRole("slider",{name:/Original clips a month/}).fill(String(clips));
        }
        await expect(verdict).toHaveText(name + " has room for that.");
        await expect(page.locator("[data-plan].fits")).toHaveCount(1);
        await expect(page.locator("[data-plan].fits")).toHaveAttribute("data-plan",name);
      }
      if (width < 640) {
        // The numbers, all four prices and the answer share one phone screen.
        await expect(page.getByRole("slider")).toHaveCount(0);
        await expect(page.locator(".plan-price:visible")).toHaveCount(4);
        const height = await page.locator("#pricing").evaluate(s => s.querySelector(".plans")!.getBoundingClientRect().bottom - s.querySelector(".finder")!.getBoundingClientRect().top);
        expect(height).toBeLessThan(580);
        await expect(page.locator("#pricing").getByRole("link",{name:"Create free account"})).toHaveAttribute("href","/auth/signup");
        // Why this plan, when only one of the two numbers asks for it.
        await page.getByRole("group",{name:/Accounts you run/}).getByText("2",{exact:true}).click();
        await expect(page.locator(".fits [data-why]")).toHaveText("Your clips need this size.");
      } else {
        await expect(page.getByRole("slider")).toHaveCount(2);
        await expect(page.locator("#pricing").getByRole("radio")).toHaveCount(0);
      }
      expect(errors).toEqual([]);
    });

    test("the practice drop is a local simulation that every card follows", async ({page}) => {
      const {errors,reads} = await mount(page,fixture());
      const writes: string[] = [];
      page.on("request", req => { if (req.method() !== "GET") writes.push(req.url()); });
      await page.goto(origin);
      const demo = page.locator("[data-demo]");
      await expect(page.locator("[data-demo-tag]")).toContainText("Nothing here is saved or published.");
      await expect(demo.locator("[data-row]:visible")).toHaveCount(3);
      // Picking an account adds its post, its day marker and its result row.
      const late = demo.getByRole("button",{name:/Late Night Cuts/});
      await expect(late).toHaveAttribute("aria-pressed","false");
      await late.click();
      await expect(late).toHaveAttribute("aria-pressed","true");
      await expect(demo.locator('[data-say="accounts"]')).toHaveText("4 accounts picked");
      await expect(demo.locator("[data-row]:visible")).toHaveCount(4);
      await expect(demo.locator("[data-cap]:visible")).toHaveCount(4);
      await expect(demo.locator("[data-over]")).toContainText("Watch his face");
      await expect(demo.locator('[data-day="Fri"] .net')).toHaveCount(4);
      await demo.locator(".wk").filter({hasText:"Sun"}).click();
      await expect(demo.locator('[data-day="Sun"] .net')).toHaveCount(4);
      await expect(demo.locator('[data-say="day"]')).toHaveText("Sunday, 8:00 PM");
      // The run ends with honest, separate outcomes and a safe retry.
      await demo.getByRole("button",{name:"Run practice drop"}).click();
      await expect(demo.locator('[data-say="run"]')).toHaveText("Practice only: 2 published, 1 to finish in TikTok, 1 failed.");
      await expect(demo.locator('[data-row="fb"]')).toContainText("Failed");
      await demo.getByRole("button",{name:"Retry this sample post"}).click();
      await expect(demo.locator('[data-row="fb"]')).toContainText("Published");
      await expect(demo.locator('[data-row="tt"]')).toContainText("Finish in TikTok");
      // Clearing every account leaves a clear next step, and reset restores the start.
      const picked = await demo.locator('[data-pick][aria-pressed="true"]').evaluateAll(nodes => nodes.map(n => n.getAttribute("data-pick")));
      expect(picked).toHaveLength(4);
      for (const id of picked) await demo.locator(`[data-pick="${id}"]`).click();
      await expect(demo.locator('[data-say="accounts"]')).toHaveText("Pick at least one account");
      await expect(demo.getByText("Pick an account to see its post.")).toBeVisible();
      await expect(demo.getByRole("button",{name:"Run practice drop"})).toBeDisabled();
      await page.locator("[data-demo-reset]").click();
      await expect(demo.locator("[data-row]:visible")).toHaveCount(3);
      await expect(demo.getByRole("button",{name:"Run practice drop"})).toBeEnabled();
      expect(writes).toEqual([]);
      expect(reads).toEqual([]);
      expect(errors).toEqual([]);
    });

    test("public pages share one brand, readable text and a menu that gets out of the way", async ({page}) => {
      const {errors} = await mount(page,fixture());
      for (const path of ["/","/privacy","/setup","/404"]) {
        await page.goto(origin+path);
        await expect(page.getByRole("link",{name:"PleaseGodOneHit home"}).first()).toBeVisible();
        await expect(page.locator(".site-nav .masc svg")).toHaveCount(1);
        await expect(page.locator("h1")).toHaveCount(1);
        const facts = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          tiny: Array.from(document.querySelectorAll<HTMLElement>("body *")).filter(e => e.offsetWidth && e.checkVisibility() && !e.closest(".sr-only") &&
            Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).length,
          endless: document.getAnimations().filter(a => a.effect?.getTiming().iterations === Infinity).length,
        }));
        expect(facts, path).toEqual({overflow:0,tiny:0,endless:0});
      }
      await page.goto(origin+"/privacy");
      await expect(page.locator(".doc-body")).toContainText("Provider credentials and upload checkpoints are encrypted separately.");
      await page.locator(".doc-toc").getByRole("link",{name:"Stopping access and deletion"}).click();
      await expect(page.locator("#deletion")).toBeInViewport();
      const footer = page.getByRole("navigation",{name:"Footer"});
      for (const [name,href] of [["How it works","/#how"],["Features","/#features"],["Pricing","/#pricing"],["FAQ","/#faq"],["Dashboard","/dashboard"],["Sign in","/auth/login"],["Create account","/auth/signup"],["Privacy","/privacy"]] as const) {
        await expect(footer.getByRole("link",{name,exact:true})).toHaveAttribute("href",href);
      }
      if (width < 900) {
        await page.goto(origin);
        const menu = page.locator("[data-menu-btn]");
        await menu.click();
        await expect(menu).toHaveAttribute("aria-expanded","true");
        await page.keyboard.press("Escape");
        await expect(page.locator("#mobile-menu")).toBeHidden();
        await expect(menu).toBeFocused();
        await menu.click();
        await page.locator("#mobile-menu").getByRole("link",{name:"Pricing"}).click();
        await expect(page.locator("#mobile-menu")).toBeHidden();
        await expect(page.locator("#pricing h2")).toBeInViewport();
        const top = await page.locator("#pricing h2").evaluate(h => h.getBoundingClientRect().top);
        expect(top).toBeGreaterThan(70);
      }
      expect(errors).toEqual([]);
    });

    test("each character works where it was cast, and sleeps until woken on a device that asks for less motion", async ({page}) => {
      const {errors} = await mount(page,fixture());
      await page.goto(origin);
      const who = (place: string) => page.locator(place).getAttribute("data-crew");
      expect(await who(".pick > .crew")).toBe("one");
      expect(await who(".plan.fits > .crew")).toBe("lucky");
      expect(await who(".take-spot > .crew")).toBe("lucky");
      expect(await who(".foot-mark > .crew")).toBe("dove");
      await expect(page.locator("[data-mate]")).toHaveCount(5);
      // Asleep: everyone is at home, the picture never changes, and there is a clear way to wake them.
      const hero = page.locator(".pick > .crew"), drawing = () => hero.locator("canvas").evaluate((c: HTMLCanvasElement) => c.toDataURL());
      await expect(hero).toHaveClass(/alive/);
      expect(await page.locator(".crew-canvas").evaluateAll(all => all.every(c => getComputedStyle(c).transform === "none"))).toBe(true);
      const asleep = await drawing();
      await page.waitForTimeout(500);
      expect(await drawing()).toBe(asleep);
      // Lucky moves to the plan that fits.
      if (width < 640) await page.getByRole("group",{name:/Accounts you run/}).getByText("40",{exact:true}).click();
      else await page.locator("[name=accounts]").fill("30");
      await expect(page.locator('[data-plan="Agency"] > .crew')).toHaveCount(1);
      await expect(page.locator(".plans .crew")).toHaveCount(1);
      await page.goto(origin+"/dashboard");
      expect(await who(".slot-fan > .crew")).toBe("snip");
      expect(await who(".rider")).toBe("snip");
      expect(errors).toEqual([]);
    });

    test("one click wakes the crew when the device asks for less motion, and it is remembered", async ({page}) => {
      const {errors} = await mount(page,fixture());
      await page.goto(origin);
      const hero = page.locator(".pick > .crew"), drawing = () => hero.locator("canvas").evaluate((c: HTMLCanvasElement) => c.toDataURL());
      const wake = page.locator("[data-wake]");
      await expect(wake).toBeVisible();
      await expect(hero).toHaveClass(/alive/);
      const asleep = await drawing();
      await wake.click();
      await expect(wake).toBeHidden();
      await expect.poll(drawing).not.toBe(asleep);
      // Everything else may move again too, not only the characters.
      expect(await page.locator(".btn-hit").first().evaluate(b => getComputedStyle(b).transitionDuration)).not.toContain("1e-05");
      await page.reload();
      await expect(wake).toBeHidden();
      await expect(hero).toHaveClass(/alive/);
      const now = await drawing();
      await expect.poll(drawing).not.toBe(now);
      // The dashboard follows the same choice, and it can be taken back there.
      await page.goto(origin+"/dashboard");
      await expect(page.locator(".slot-fan > .crew")).toHaveClass(/alive/);
      if (width > 768) {
        await page.getByRole("button",{name:"Let the crew nap"}).click();
        await page.goto(origin);
        await expect(page.locator("html")).not.toHaveAttribute("data-moves","");
      }
      expect(errors).toEqual([]);
    });

    test("the crew moves, naps on request, and plays from the keyboard", async ({page}) => {
      await page.emulateMedia({reducedMotion:"no-preference"});
      const {errors} = await mount(page,fixture());
      await page.goto(origin);
      const hero = page.locator(".pick > .crew");
      await expect(hero).toHaveClass(/alive/);
      const height = (place: string) => page.locator(place+" canvas").evaluate(c => new DOMMatrix(getComputedStyle(c).transform).f);
      await expect.poll(() => height(".pick > .crew"),{timeout:8000}).toBe(0);
      const drawing = () => hero.locator("canvas").evaluate((c: HTMLCanvasElement) => c.toDataURL());
      // Alive means the picture keeps changing. Asleep means it does not change at all.
      const first = await drawing();
      await expect.poll(drawing).not.toBe(first);
      const nap = page.locator("[data-playpen] [data-nap]");
      await nap.click();
      await expect(nap).toHaveText("Wake the crew");
      await page.evaluate(() => scrollTo({top:0,behavior:"instant"}));
      await expect.poll(async () => { const a = await drawing(); await page.waitForTimeout(250); return a === await drawing(); },{timeout:8000}).toBe(true);
      await page.reload();
      await expect(nap).toHaveText("Wake the crew");
      await nap.click();
      await expect(nap).toHaveText("Let the crew nap");
      // Enter tosses one up. Pressing again in the air keeps the count going.
      const lucky = page.getByRole("button",{name:"Play with Lucky"}), air = () => height("[data-mate] >> nth=1 >> .crew");
      await expect(page.locator("[data-mate] >> nth=1 >> .crew")).toHaveClass(/alive/);
      await expect.poll(air,{timeout:8000}).toBe(0);
      await lucky.focus();
      await page.keyboard.press("Enter");
      await expect.poll(air).toBeLessThan(-30);
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-count]")).toHaveText("1");
      await expect.poll(air,{timeout:8000}).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth) - width).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
    });

    test("live mode requires approval before D1 queues three YouTube uploads with independent fixture results", async ({page}) => {
      const {errors} = await mount(page,fixture());
      const ws = crypto.randomUUID();
      const draft = crypto.randomUUID();
      const user = {id:"user",workspaceId:ws,email:"creator@example.test",sessionId:"test",sessionKey:"fixture"};
      const DB = database();
      const deliveries: string[] = [];
      const env = {
        DB, APP_ORIGIN:origin, GRANT_KEY:btoa("x".repeat(32)), LOCAL_YOUTUBE_LIVE:"true",
        YOUTUBE_CLIENT_ID:"fixture",YOUTUBE_CLIENT_SECRET:"fixture",YOUTUBE_PROJECT:"fixture",
        MEDIA:{head:async () => ({etag:"same-content",size:1000,customMetadata:{draft}})},
        PUBLISH:{sendBatch:async (messages: {body:{id:string}}[]) => deliveries.push(...messages.map(m=>m.body.id))},
      } as unknown as Env;
      await DB.prepare("INSERT INTO workspaces(id,workos_id,created_at) VALUES (?,?,0)").bind(ws,user.id).run();
      await DB.prepare(`INSERT INTO drafts(id,workspace_id,object_key,name,bytes,status,media,fingerprint,created_at,updated_at)
        VALUES(?,?,'object','draft.mp4',1000,'ready',?,'same-content',0,0)`)
        .bind(draft,ws,JSON.stringify({width:1080,height:1920,duration:10})).run();
      const channels = ["private", "unlisted", "public"];
      for (const visibility of channels) {
        await connect(env,ws,"youtube",{access:"fixture-"+visibility},[{externalId:visibility,handle:"@"+visibility}]);
      }

      await page.route(origin+"/api/**",async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/workspace") return route.fulfill({json:url.searchParams.get("scope") === "results"
          ? await results(env,ws,url.searchParams) : await workspace(env,user,url.searchParams)});
        if (url.pathname === "/api/draft" && route.request().method() === "GET") {
          return route.fulfill({json:await getDraft(env,ws,url.searchParams.get("id"))});
        }
        if (url.pathname === "/api/draft") return route.fulfill({json:await saveDraft(env,ws,route.request().postDataJSON())});
        if (url.pathname === "/api/distribute") {
          const result = await runDistribution(env,ws,route.request().postDataJSON());
          if ("batchId" in result) await dispatch(env);
          return route.fulfill({json:result});
        }
        return route.fallback();
      });
      await page.goto(origin+"/dashboard?draft="+draft);
      await expect(page.locator("#youtube-live")).toContainText("YouTube publishing is live");
      await expect(page.locator("#youtube-live")).toContainText("local server running");
      for (const visibility of channels) {
        await choose(page,"@"+visibility);
        const fields = page.locator("#options article").filter({hasText:"@"+visibility});
        await fields.locator("textarea").fill("Description for "+visibility);
        const picker = fields.getByRole("combobox",{name:"Visibility",exact:true});
        await expect(picker).toHaveValue("");
        await picker.selectOption(visibility);
        for (const select of (await fields.locator("select").all()).slice(1)) await select.selectOption("false");
      }
      await approveRights(page);
      await page.locator("#review").click();
      await expect(page.locator("#confirmation")).toBeVisible();
      await expect(page.locator("#confirmation-heading")).toHaveText("Publish to YouTube now?");
      await expect(page.locator("#live-visibility")).toHaveText("Real YouTube uploads · 1 Public · 1 Unlisted · 1 Private");
      await expect(page.locator("#publish")).toHaveText("Publish · 3 YouTube channels");
      await expect(page.locator("#summary article")).toHaveCount(3);
      expect((await results(env,ws,new URLSearchParams())).jobs).toHaveLength(0);
      expect(deliveries).toHaveLength(0);
      await page.locator("#publish").click();
      await expect(page.locator("#results article").filter({hasText:"Queued"})).toHaveCount(3);
      expect(deliveries).toHaveLength(3);
      const executions: string[] = [];
      for (const id of [...deliveries, ...deliveries]) {
        await consume(env,id,async (_env,provider,grant,account,post) => {
          executions.push(account.externalId);
          expect(provider).toBe("youtube");
          expect(grant.access).toBe("fixture-"+account.externalId);
          expect(post.objectKey).toBe("object");
          expect(post.options.caption).toBe("Description for "+account.externalId);
          expect(post.options.privacy).toBe(account.externalId);
          return {status:"published",providerId:"fixture-"+account.externalId};
        });
      }
      expect(executions.sort()).toEqual([...channels].sort());
      await page.locator("[data-refresh]:visible").click();
      await expect(page.locator("#results article").filter({hasText:"Published"})).toHaveCount(3);
      for (const visibility of channels) {
        await expect(page.locator("#results article").filter({hasText:"@"+visibility})).toContainText("fixture-"+visibility);
      }
      expect(errors).toEqual([]);
    });
  });
}
