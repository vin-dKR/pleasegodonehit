# Brand

The crew, their portraits and the lettering are drawn in code, in `src/scripts/brand/`. Nothing is traced or licensed.

## The crew

Five characters, all kept, each with a job. `CAST` in `src/scripts/brand/index.ts` is the single list of who works where.

| Character | Idea | Works in |
| --- | --- | --- |
| Hope | A 1, praying, with one eye open to check the views | Menu logo, empty library, empty search, setup page |
| One | The one hit itself, looking up | Hero |
| Snip | Living scissors. The finger loops are its eyes | Upload box, dragging a file in, the upload bar |
| Lucky | A lucky rabbit with scissor blades for ears | Pricing, closing section, empty calendar |
| Dove | A carrier dove whose beak makes the cut | Browser tab, home screen, footer, accepted drops, empty accounts, page not found |

All five meet on the stage in the "Meet your good-luck crew" section, where visitors can throw them around.

## How they move

There is no animation library. `motion.ts` draws each character on its own small canvas.

- **Poses.** `cast.ts` draws a character from a set of numbers: squash, lean, arms, ears, eyelids and so on.
- **Moves.** `clips.ts` changes those numbers over time. Every move winds up, goes, overshoots and settles.
- **Follow-through.** Springs add what lags behind: ears, tail, lean, eyes.
- **Motion blur.** Fast frames are drawn up to 20 times between the last position and the new one, then averaged, like a camera shutter. A slow device gets fewer.
- **Stage.** `../playpen.ts` adds gravity, bounces and collisions.
- **Menu logo.** `reel.ts` spins all five faces like a slot machine and always lands on Hope.

`<Crew name="one" />` renders a still on the server. A script brings it to life with `bringToLife(host)`, or `whenSeen(host)` to wait until it is on screen. Use `enter()` for an entrance, so a sleeping character is simply there.

## Rules

- Characters stand on something: a card, a letter, a bar. Never float one in space.
- They react to something real: a landing, a match, an upload, an accepted drop. One character per scene, except on the stage.
- Text and buttons never wait for a character.
- **Everyone can stop and start them.** The eye button lets the crew nap or wakes it, on every page, and the choice is kept. Without JavaScript, stills are in the page.
- **Devices that ask for less motion start asleep.** The hero then shows a "Wake the crew" bubble. Waking the crew also turns the rest of the interface motion back on, because the visitor asked for it. `data-moves` on `<html>` means motion is welcome, `data-dozy` means nobody has chosen yet. Use `calm()` from `src/scripts/calm.ts` before animating anything else.
- Nothing is drawn for characters that are off screen or asleep. They doze off after 25 seconds without input.
- Yellow is for the crew, Review, Publish and "this one". Blue is for anything interactive.
- White fur cools down on light surfaces through the `--fur-*` colors in `base.css`. Do not recolor it by hand.
- Use the `simple` portrait below about 40px. It has a bigger eye and beak so a browser tab stays readable.

## Changing something

- **Who works where:** edit `CAST`. Entrances live with the page that owns them: `landing.ts`, `site.ts` for the footer and page not found, `polish.ts` for the dashboard. Dove's entrances fly, so another name there needs a different entrance.
- **A drawing or the browser tab icon:** edit it, then run `npx tsx scripts/brand-assets.ts` to rewrite `public/favicon.svg`, `public/apple-touch-icon.png` and `public/brand/`.

Two other lettering styles and the logo comparison dock were removed once the crew was chosen. They are in commit `64aea67`.

## Stills

`src/assets/clips/` holds five original 3D renders made for this project: a podcast mic, a buzzer beater, a stream setup, a comedy stage and a pool shot. They contain no people, logos or third-party material. They illustrate sample clips and are labelled that way on the page.
