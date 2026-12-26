# Company Search — FileSure project

A company-search page over the **600 fictional companies supplied in the brief**
(`companies.csv`). It is built for the way people actually search: they type a
company's **old name**, they make **spelling mistakes**, or they paste a
**company number** — and several companies often share almost the same name.

## What it does

- **Search by current name, old name, or company number** (full or partial).
  Old-name matches are badged ("Matched old name: …") so the user understands
  why a differently-named company appeared.
- **Typo tolerance:** every query word must match a name word exactly, as a
  prefix, or within a small edit-distance budget (longer words get more room).
  `Bluepeck` and `Manthan Logistcs` still find the right companies.
- **Name normalisation:** `Pvt. Ltd.`, `Private Limited` and `PVT LTD` are the
  same thing; punctuation and extra spaces never break a search.
- **Near-twins stay separable:** every card shows state, incorporation date,
  paid-up capital, type and company number next to the status pill, because
  the list contains up to five companies with the identical name.
- **Filters** for state and status (plus company type), sorting by relevance,
  incorporation date or name, and live suggestions while typing.
- **Honest empty state:** when nothing matches it says so, suggests what to
  try next, and offers "Did you mean …?" chips. A malformed company number
  gets a format explanation — but a *partial* number is treated as a search,
  not an error.
- Recent searches, copy-CIN, and CSV export of the filtered results.
- **Try-it example chips** (typo / old name / twins / partial number), a stats
  strip, plain-English match-reason badges ("Spelling-tolerant match"), a
  **compare tray** (pick up to 3 same-name companies, see them side by side),
  "similar companies" inside the profile, and `/` to jump to search.
- Mobile-responsive, keyboard-navigable suggestions, labelled controls.

## How search ranks results

Exact company number → current name starts with query → old name starts with
query → current name contains → old name contains → typo-tolerant current
name → typo-tolerant old name → company number contains. Ties break by name,
then state, then company number, so ordering is stable.

## Tech — deliberately dependency-free

| File | What it does |
|---|---|
| `index.html` / `styles.css` | Page structure and design |
| `app.js` | Browser UI: inputs, debounce, rendering, dialog |
| `logic.js` | Pure search / filter / sort / fuzzy logic (no DOM) |
| `data.js` | The 600 companies, generated from `companies.csv` |
| `companies.csv` | The list supplied in the brief, as downloaded |
| `tests/logic.test.mjs` | 23 unit tests (Node's built-in `node:test`) |
| `ai-chats/` | Full AI chat exports used to build this, as the brief asks |

Keeping the logic in `logic.js` with zero DOM code means the exact functions
the page runs are the ones under test.

## Run it

```bash
python3 -m http.server 8000   # then open http://localhost:8000
node --test                   # 23 tests
```

Any static host works (Vercel / Netlify / GitHub Pages) — no build step.

## Decisions and trade-offs

- **No framework:** the brief is one focused feature; static files deploy
  anywhere, load instantly, and the logic ports into a Next.js page later.
- **Edit distance over a search library:** 600 rows is small, so a capped
  Levenshtein check per word is instant and explainable; at lakhs of rows
  this moves server-side with trigram/full-text indexing.
- **Sample data is labelled, never dressed up:** the companies are fictional
  and the page says so. Fields the CSV does not contain (directors, filings)
  are not invented.
- **What I would do next with real data:** replace `data.js` with an API
  (`GET /api/companies?q=&state=&status=`), add director search, and show
  filing/compliance history on the profile.
