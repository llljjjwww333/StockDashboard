The canonical exchange calendar is `market_calendar.json`. It records the published 2026 Shanghai closures and 2026–2028 NYSE closures and shortened sessions; source URLs and covered years are included in the file. Dates outside the published coverage retain the weekday schedule until an official calendar is added.

After updating the canonical file from exchange announcements, run `node scripts/sync_market_calendar.cjs` from the repository root. The frontend copy allows each Docker service to build independently. Frontend tests verify that both copies match.
