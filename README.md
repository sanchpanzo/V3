# Verdant Ledger — Sales Analytics Platform

Verdant Ledger is a static, multi-page university project for **Digital Engineering** at **Narxoz University, School of Digital Technologies**. It combines a presentation website with a working browser-based sales analytics tool.

**Live URL:** `https://<user>.github.io/<repo-name>/` (replace with the deployed URL)

## Project overview

- **Topic:** Sales Analytics Platform: analysis of sales and visualization of key business indicators
- **Authors:** Yrysbek Sanzhar [and second author]
- **Stack:** HTML5, CSS3, vanilla JavaScript (ES modules), no build step
- **Libraries (CDN, pinned):** Chart.js `4.4.7`, PapaParse `5.4.1`
- **Data processing:** CSV parsing, analysis, and storage run locally in the browser. No data is sent to a server by default.
- **Demo dataset:** `data/demo_sales.csv`, 1,500 rows of synthetic retail sales over 12 months (2025).

## Run locally

Node.js 20+ is required for the Chat bot API endpoint (`/api/chat`).

1. Copy `.env.example` to `.env` and set `API_KEY` (keep real keys out of git; on deployment set `API_KEY` as a hosting environment variable).
2. Start the local server:
   ```bash
   node server.mjs
   ```
3. Open <http://localhost:8123/analytics.html>.

`server.mjs` serves the static site and handles `/api/chat`. The front-end never calls an external LLM API directly. If `API_KEY` is not configured, Chat bot falls back to the local deterministic sales analyst.

## Deploy to GitHub Pages

1. Push this repository to GitHub (the workflow runs on `main`).
2. Go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The workflow in `.github/workflows/pages.yml` publishes the repository root with no build step.
4. Update the **Live URL** placeholder above once the site is deployed.

All internal URLs are relative, so the site works under `https://<user>.github.io/<repo-name>/`. `404.html` stays in the root.

## CSV format guide

The analytics tool accepts a reasonably formatted sales CSV.

- **Extension:** `.csv`
- **Delimiters:** comma, semicolon, or tab (auto-detected)
- **Encoding:** UTF-8, with or without BOM
- **Size:** up to ~50,000 rows for smooth in-browser analysis (`config.js`)

| Column | Description | Example |
|---|---|---|
| `order_id` | Unique order identifier | `ORD-1001` |
| `date` | Order date | `2025-03-14` |
| `product` | Product name | `Wireless Mouse` |
| `category` | Product category | `Electronics` |
| `region` | Sales region | `North` |
| `channel` | Sales channel | `Online` |
| `quantity` | Units sold | `3` |
| `unit_price` | Price per unit | `24.99` |
| `discount` | Discount rate (0–0.95 or percent) | `0.10` |
| `cost` | Unit cost | `14.00` |
| `customer_id` | Customer identifier | `C0102` |
| `revenue` | Optional; computed when missing | `67.47` |

Columns are auto-detected and can be corrected in the mapping form before analysis. If `revenue` is missing, it is computed as `quantity × unit_price × (1 − discount)`. The cleaning report lists trimmed values, parsed dates/numbers, duplicates removed, invalid values, and missing mapped values.

You can download a sample file from the Analytics page with **Download sample CSV**.

## Browser storage

When you upload a CSV and confirm the column mapping, the raw CSV text, file name, save time, row count, confirmed mapping, and current filters are stored in **IndexedDB** (database `verdant-ledger`) on your device. This avoids the ~5 MB `localStorage` limit.

- After a refresh or a later visit, `analytics.html` restores the saved file and reruns the full pipeline: cleaning report, KPIs, charts, table, findings, and the Data agent.
- Changing date/category/region filters updates the saved filters after a short debounce.
- A new uploaded file replaces the previous saved record.
- The bundled demo dataset is **never saved**. If a saved file exists, loading the demo asks for confirmation first and keeps the saved file intact.
- Use **Remove saved data** on the Analytics page to delete the record and reset the display to the empty state.
- Storage is optional: if IndexedDB is blocked or its quota is exceeded, the analysis still works for the current session and a clear message is shown.

Nothing is uploaded to a server in the default local mode.

## AI tools used

Fill in the placeholders with the tools you actually used for each deliverable.

| Deliverable | AI tool | Notes |
|---|---|---|
| Site structure, analytics workflow, documentation | `[TOOL NAME]` | `[how it was used and reviewed]` |
| Gallery illustrations / prompts | `[TOOL NAME]` | `[replace SVG placeholders with generated images]` |
| Media explainer animation and captions | `[TOOL NAME]` | `[how it was used and reviewed]` |
| Ambient audio loop | `[TOOL NAME or “generated with Node.js”]` | Off by default |

The gallery SVGs currently in `assets/gallery/` are placeholders authored in the project palette; each has a documented prompt in `gallery.html`.

## Accessibility and quality notes

- Semantic landmarks, labeled controls, visible focus states, keyboard navigation.
- `aria-live` status regions for upload, restore, storage, chatbot, and contact confirmation.
- Charts include labeled axes and tooltips; each chart has a table alternative, and the heatmap is an HTML table.
- Respects `prefers-reduced-motion`.
- No API keys or tokens belong in front-end code; the optional LLM proxy reads them from server environment variables.

## License

The **MIT License** in `LICENSE` covers the project code and documentation. Images in `assets/gallery/` are subject to the terms of the AI tools that generated them (or the tool named in placeholders if they are replaced later), and may not be covered by this code license.

## Demo data disclaimer

`demo_sales.csv` is synthetic data created for educational presentation. It must not be presented as real business data.
