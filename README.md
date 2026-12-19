# Experiments
RevOps tools and experiments — pipeline, forecasting and CRM data, built against HubSpot with Claude.

## Projects

### [Forecast Variance Explainer](./forecast-variance-explainer/)
Explains the week-on-week move in a sales forecast deal by deal — what was
added, won, slipped or shrank — in a note a VP can read on Monday. The
breakdown reconciles exactly to the headline change. Pairs with the forecasting
tool below.

### [Deal Inspection](./deal-inspection/)
Establishes whether a pipeline represents genuine buying intent, deal by deal,
from evidence already in the CRM. Scores the three of the six inspection
questions a CRM can honestly answer, reads the logged conversation for the
other three, and discards any AI verdict whose supporting quote is not found
verbatim. Read-only, CRM-agnostic behind a one-file adapter, HubSpot first.

### [RevOps Forecasting Tool](./revops-forecasting-tool/)
A full-stack revenue operations forecasting tool with HubSpot CRM integration.
Embeds directly into HubSpot as a CRM Card. Supports weighted pipeline, forecast
categories, historical win-rate, and trend-based forecasting methods.

## Automation

[`.github/workflows/portfolio-projects.yml`](./.github/workflows/portfolio-projects.yml)
runs weekly, finds any new top-level project directory, and adds a card for it
to the portfolio at [chaimohan.xyz](https://chaimohan.xyz). See
[portfolio/scripts/AGENT.md](./portfolio/scripts/AGENT.md).

## Claude Code mods

[`.claude/settings.json`](./.claude/settings.json) loads the
[burn-meter](https://github.com/OneWave-AI/claude-code-mods/tree/main/burn-meter)
mod — a session-spend band above the prompt — for sessions started in this
repository. It expects a clone of the mods repo at `~/claude-code-mods`:

```bash
git clone https://github.com/OneWave-AI/claude-code-mods.git ~/claude-code-mods
```

Add more mods by appending their directories to `CLAUDE_CODE_PLUGIN_DIRS`,
separated by `:`. Plugin directories are read at startup, so a change takes
effect in the next session. `/burn` opens the detail pane; `/burn demo` shows
the band without waiting for real spend.
