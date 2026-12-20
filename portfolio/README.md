# chai

A single-file personal site. No build step, no dependencies. Open `index.html`.

## Editing

Content lives in three arrays at the top of the `<script>` block: `WORK`, `LINKS`
and `EDU`. The two intro paragraphs are plain HTML in the body. Every work row
expands to show its `note`. The profile photo is `chai.png`.

## Unverified copy

Nothing on the page is invented. Every claim traces to the LinkedIn profile or
to notes supplied by Chai.

Figures still missing, where the work is described but the result is not:
MEDDICC adoption (how many AEs), closed-lost recovery (deals or value), ISV
partner count and influenced pipeline, Claude app library size and users. Add
them to the iplicit note in `WORK` when known. Rough numbers beat none.


## Logos

`logos/*.png`, one per organisation, every file a 72x72 square shown at 34x34
with `border-radius:20%` and `object-fit:cover`, so each mark fills its tile
with no white padding around it.

Three treatments, because the sources are three different shapes:

- Full-bleed colour tiles (QUB, Nottingham, Zeni) are scaled to cover the
  square. They already carry their own background.
- Finner is a wide mark on transparency, so it is trimmed and then extended on
  **black**, its own background, rather than white.
- Wordmarks on white (POLIMI, DCKAP, ProsperoHub, iplicit) are trimmed and
  centred on a white square. Their own background is white, so the tile reads as
  part of the logo rather than as padding.

White is baked into those wordmark images rather than applied in CSS, because
they are dark-on-white and would vanish on the dark theme. Inverting them was
not an option: it turns DCKAP's orange rhino blue.

Regenerating from a new source:

```sh
# colour tile
convert src.png -background white -alpha remove -alpha off \
  -resize 72x72^ -gravity center -extent 72x72 -strip logos/name.png
# wordmark on white
convert src.png -background white -alpha remove -alpha off \
  -fuzz 3% -trim +repage -resize 68x56 \
  -gravity center -extent 72x72 -strip logos/name.png
# mark on its own dark background (see finner)
convert src.png -background black -alpha remove -alpha off \
  -fuzz 8% -trim +repage -resize 70x50 \
  -gravity center -background black -extent 72x72 -strip logos/name.png
```

Each chip links to that organisation's site. The chip sits outside the row's
`<button>`, because a button cannot legally contain a link, and the click
handler ignores anything inside `.logo` so following a logo does not also
toggle the row.


## GitHub section

The commit calendar and repo list are fetched in the visitor's browser from
GitHub's public REST API, which sends `Access-Control-Allow-Origin: *`. No key,
no build step, no third-party service, and it never goes stale.

Two limits worth knowing:

- `users/{u}/events/public` only covers roughly the last 90 days and 300 events,
  which is what bounds how far back the month arrows can step. The real
  contribution calendar is GraphQL-only and needs a token, so it is not an option
  for a static page.
- Unauthenticated requests are capped at 60/hour per IP. On any failure the
  section degrades to a short note and a profile link rather than a broken grid.

Change `GH_USER` to point it at a different account.

## Colour

Two custom properties set per theme: `--ac` rust and `--ac2` teal, opposite each
other on the wheel. Rust marks the work list, teal marks anything you can click
through to. Change those two values and the page follows.

## Interactions

- Hovering a list dims the other rows; the hovered row slides and its year opens up
- Click a company to expand. The plus turns to a minus over a half turn
- Haptics: `navigator.vibrate` on expand, collapse, outbound links and the theme toggle.
  Android Chrome only, iOS Safari has never supported it. The sound effects and their
  toggle were removed from the site; `SOUND.md` is kept for reference.
- Light/dark toggle, saved, follows the system by default, drives `theme-color`
- All motion off under `prefers-reduced-motion`

## Deploying

One HTML file plus one image. GitHub Pages, Netlify, Vercel, any static host.
