# Weekly projects agent

A GitHub Actions workflow looks at this repository once a week and puts any new
project on the site. It publishes straight to production — there is no review
step.

It runs inside the repository on purpose. A cloud agent outside it has no push
credential for this repo, so it can read but cannot publish; `GITHUB_TOKEN`
inside Actions can. The workflow is `.github/workflows/portfolio-projects.yml`,
on Mondays at 07:32 UTC, and the Actions tab will run it on demand.

## What it does

1. Checks out `main`.
2. Runs `node portfolio/scripts/sync-projects.mjs check`, which lists top-level
   directories with no card in the `PROJECTS` array of `portfolio/index.html`.
3. Stops there if nothing is new, which is the usual week.
4. Otherwise runs `sync-projects.mjs autoadd`: the display name comes from the
   directory, the description from the first paragraph of its README, and the
   category from keywords in both.
5. Verifies the `PROJECTS` array still parses, every card has all four fields,
   every category is one the page knows how to render, and that nothing but
   `portfolio/index.html` changed. Any of those failing stops the push.
6. Commits to `main` and pushes. Vercel deploys `main` to chaimohan.xyz.

## What counts as a project

Any top-level directory that is not hidden and is not in the script's `SKIP`
set — `portfolio`, `node_modules`, `scripts`, `docs`, `assets`. A directory does
not need a README, though the agent uses one when it is there.

To keep a directory off the site for good, add its name to `SKIP` in
`sync-projects.mjs`.

## Categories

The site groups projects under Sales, Marketing, Data & reporting, Operations
and Other, because a flat list stops being readable somewhere around a dozen
entries. A card's `cat` field holds the key; `CATEGORIES` in
`portfolio/index.html` holds the labels and icons, and is the only place to add
a new group.

The agent guesses from keywords in the directory name and README — "pipeline"
or "forecast" means sales, "campaign" or "lead" means marketing, and so on, in
the order listed in `CATEGORY_HINTS`. Anything it cannot place goes to Other,
which renders normally rather than vanishing.

**The guess is often wrong and always cheap to fix**: edit the one word in
`portfolio/index.html`. Nothing downstream depends on it. A category the page
does not define fails the weekly check rather than being published, so a typo
cannot quietly bury a project.

The language is no longer shown on the site — it was clutter next to a
one-line description. The script still works it out for the Actions run
summary, but it is not written into the card.

## The script

Deterministic, no network, no dependencies.

```
node portfolio/scripts/sync-projects.mjs check
node portfolio/scripts/sync-projects.mjs autoadd
node portfolio/scripts/sync-projects.mjs add --dir foo --name "Foo" --desc "..." --cat sales
node portfolio/scripts/sync-projects.mjs add --dir NAME --name "Display Name" \
  --desc "One line." [--lang JavaScript]
```

`autoadd` is what the workflow runs. `add` is for writing a card by hand, which
reads better — the workflow's wording is only as good as the README's opening
paragraph.

`check` prints `{ carded: [...], new: [...] }`. Each new entry carries the
directory's dominant language, guessed from file extensions, and the first
prose line of its README.

`add` appends an entry to `PROJECTS` in the array's existing format, and adds
the language to `LANG_COLOR` with its GitHub Linguist colour if it is missing —
without that the language dot renders colourless.

## House rules for the description

These are for a card written by hand, and the standard `autoadd` is measured
against. If a weekly card reads badly, rewrite it with `add` and push.

- One sentence, about 20 words, no full stop missing and no marketing.
- Say what the thing does, not that it is "a tool for" doing it.
- Match the existing cards in tone. Read them before writing a new one.
- Only claim what the code and README support. An empty scaffold is described
  as a scaffold.

## A project with no README

It still gets a card, with a placeholder description, and the workflow summary
flags it. Give the directory a README, or replace the card by hand with `add`.

## Changing or stopping it

Edit `.github/workflows/portfolio-projects.yml`: the `cron` line is the
schedule, and disabling the workflow in the Actions tab stops it without
deleting anything.
