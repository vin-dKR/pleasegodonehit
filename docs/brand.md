# Brand

The mascot and lettering are drawn in code, in `src/scripts/brand/`. Nothing is traced or licensed.

## Status

The direction is **not final**. `src/scripts/brand/index.ts` holds the current default: the Hope mascot, Block lettering, shown in an app tile. Five mascots and three letterings are available to compare.

| Mascot | Idea |
| --- | --- |
| Hope | A 1, praying, with one eye open to check the views |
| One | The one hit itself, looking up |
| Snip | Living scissors. The finger loops are its eyes |
| Lucky | A lucky rabbit with scissor blades for ears |
| Dove | A carrier dove whose beak makes the cut |

## Compare on real pages

Set `PUBLIC_BRAND_LAB=1` when building or running the dev server. A "Logo lab" dock appears on every page and swaps the mascot, lettering and tile live. Normal builds and deploys do not set the variable, so visitors never see it.

```sh
PUBLIC_BRAND_LAB=1 npm run dev
```

## After choosing

1. Set the choice in `src/scripts/brand/index.ts`.
2. Run `npx tsx scripts/brand-assets.ts` to rewrite `public/favicon.svg`, `public/apple-touch-icon.png` and `public/brand/`.
3. Delete `components/BrandLab.astro`, `scripts/brand/lab.ts` and the unused drawings.

## Using it

- The mascot looks up by default. Moods: `hope`, `wow` for success, `sleep` for quiet screens, `oops` for errors.
- `free` mascots are cut flat at the bottom so they can perch on an edge. Never float one in space.
- Yellow is for the mascot, Review, Publish and "this one". Blue is for anything interactive.
- Below about 40px use `simple`, which drops fine lines.
- White bodies cool down on light surfaces by themselves. Do not recolor them by hand.

## Stills

`src/assets/clips/` holds five original 3D renders made for this project: a podcast mic, a buzzer beater, a stream setup, a comedy stage and a pool shot. They contain no people, logos or third-party material. They illustrate sample clips and are labelled that way on the page.
