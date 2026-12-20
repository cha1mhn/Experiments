# Deploy the deal health card

Two parts: the API the card reads, and the card itself. Run these on your own
computer; the repo is `deal-inspection/`.

## 1. The API (Vercel)

`api/health.js` serves `GET /api/card/health?dealId=...` from the engine. It
reads `examples/live-deals.json` (a snapshot) and requires the header
`x-health-key`.

```bash
cd deal-inspection
npm i -g vercel
vercel login
vercel deploy --prod            # accept the defaults, root = deal-inspection
openssl rand -hex 24            # make a key, then:
vercel env add HEALTH_API_KEY production   # paste the key
vercel deploy --prod            # redeploy so the key is live
curl -H "x-health-key: <key>" "https://<your-app>.vercel.app/api/card/health?dealId=383336028900"
```

The curl should return JSON with `"score": 18` for OperForce.

## 2. The card (HubSpot)

1. In `hubspot-card/src/app/app-hsmeta.json`, replace `https://YOUR_BACKEND_URL`
   with `https://<your-app>.vercel.app`.
2. In `hubspot-card/src/app/cards/DealHealth.jsx`, send the key as the
   `x-health-key` header on the `hubspot.fetch` call. Note the key is then
   visible to anyone who can read the card code.
3. Upload:

```bash
npm i -g @hubspot/cli
hs account auth                 # paste a personal access key from your portal
cd hubspot-card
hs project upload
```

4. Add the card: open a deal, Customize, add the "Deal health" card to the
   middle column.

## Known limits

- Custom cards need a plan that supports UI extensions. Check that first.
- The API serves a snapshot. For live data, set `HUBSPOT_ACCESS_TOKEN` and swap
  the file lookup for the HubSpot adapter.
