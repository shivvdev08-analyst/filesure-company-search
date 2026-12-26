// logic.js — pure search / filter / sort logic for Company Search.
//
// No browser or DOM code here, so the same functions run in the web page
// (imported by app.js) and in Node for the unit tests.
//
// The brief's hard cases drive this file:
//   * people type a company's OLD name, not its current registered name
//   * people make spelling mistakes ("Bluepeck", "logistcs")
//   * people paste a company number (CIN), sometimes only part of it
//   * near-twin companies share a name and must stay distinguishable

// A CIN is 21 characters: L/U, 5-digit industry code, 2-letter state code,
// incorporation year, 3-letter type code, 6-digit number.
// Example: U72900KA2018PTC100137
export const CIN_PATTERN = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/;

export function isValidCIN(value) {
  return typeof value === "string" && CIN_PATTERN.test(value.trim().toUpperCase());
}

export function classifyQuery(rawQuery) {
  const query = (rawQuery ?? "").trim();
  if (!query) return { kind: "empty", query: "" };
  const compact = query.replace(/\s+/g, "").toUpperCase();
  const looksLikeCIN =
    /^[LU]\d/.test(compact) ||
    (compact.length >= 12 && /^[A-Z0-9]+$/.test(compact) && /\d/.test(compact) && !/\s/.test(query));
  if (looksLikeCIN) {
    return isValidCIN(compact)
      ? { kind: "cin", query: compact }
      : { kind: "invalid-cin", query: compact };
  }
  return { kind: "name", query };
}

// --- name normalisation -------------------------------------------------
// "Pvt. Ltd.", "Private Limited" and "PVT LTD" should all match each other,
// and punctuation / extra spaces should never break a search.
const SUFFIX_WORDS = new Map([
  ["pvt", "private"],
  ["ltd", "limited"],
  ["llp", "llp"],
  ["opc", "opc"],
]);

export function normalizeName(value) {
  return (value ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => SUFFIX_WORDS.get(word) ?? word)
    .join(" ");
}

function tokensOf(value) {
  const normalized = normalizeName(value);
  return normalized ? normalized.split(" ") : [];
}

// Levenshtein edit distance with an early exit once it exceeds `cap`,
// so fuzzy matching 600 companies stays instant.
export function editDistance(a, b, cap = 2) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > cap) return cap + 1;
    previous = current;
  }
  return previous[b.length];
}

// How much typo room a word gets: short words must be exact-ish,
// longer words can survive 1-2 wrong letters.
function typoBudget(word) {
  if (word.length <= 3) return 0;
  if (word.length <= 6) return 1;
  return 2;
}

// Every query word must match some word of the company name — exactly,
// as a prefix ("logist" -> "logistics"), or within the typo budget.
function fuzzyTokenMatch(queryTokens, nameTokens) {
  return queryTokens.every((queryToken) =>
    nameTokens.some(
      (nameToken) =>
        nameToken === queryToken ||
        nameToken.startsWith(queryToken) ||
        queryToken.startsWith(nameToken) ||
        editDistance(queryToken, nameToken, typoBudget(queryToken)) <= typoBudget(queryToken),
    ),
  );
}

// Rank one company against a query. Lower tier = better match.
//   0 exact company number        4 old name contains query
//   1 current name starts with    5 typo-tolerant current-name match
//   2 old name starts with        6 typo-tolerant old-name match
//   3 current name contains       7 company number contains query
//  -1 no match
export function matchTier(company, rawQuery) {
  const query = (rawQuery ?? "").trim();
  if (!query) return 3; // browse mode
  const cin = company.cin.toLowerCase();
  const compactQuery = query.replace(/\s+/g, "").toLowerCase();
  if (cin === compactQuery) return 0;

  const normalizedQuery = normalizeName(query);
  const name = normalizeName(company.name);
  const oldName = normalizeName(company.oldName ?? "");
  if (name.startsWith(normalizedQuery)) return 1;
  if (oldName && oldName.startsWith(normalizedQuery)) return 2;
  if (name.includes(normalizedQuery)) return 3;
  if (oldName && oldName.includes(normalizedQuery)) return 4;

  const queryTokens = tokensOf(query);
  if (queryTokens.length && fuzzyTokenMatch(queryTokens, tokensOf(company.name))) return 5;
  if (oldName && queryTokens.length && fuzzyTokenMatch(queryTokens, tokensOf(company.oldName))) return 6;
  if (cin.includes(compactQuery)) return 7;
  return -1;
}

// Did this result match through its old name? The UI badges it so the
// user understands why a differently-named company appeared.
export function matchedViaOldName(company, rawQuery) {
  if (!company.oldName) return false;
  const tier = matchTier(company, rawQuery);
  return tier === 2 || tier === 4 || tier === 6;
}

export function searchCompanies(companies, rawQuery) {
  return companies
    .map((company) => ({ company, tier: matchTier(company, rawQuery) }))
    .filter((entry) => entry.tier >= 0)
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        a.company.name.localeCompare(b.company.name) ||
        a.company.state.localeCompare(b.company.state) ||
        a.company.cin.localeCompare(b.company.cin),
    )
    .map((entry) => entry.company);
}

export function getSuggestions(companies, rawQuery, limit = 6) {
  if (!(rawQuery ?? "").trim()) return [];
  return searchCompanies(companies, rawQuery).slice(0, limit);
}

// "Did you mean ...?" for the empty state: closest company names by
// edit distance over the first significant word, deduplicated.
export function didYouMean(companies, rawQuery, limit = 4) {
  const queryTokens = tokensOf(rawQuery).filter((t) => t.length >= 3);
  if (!queryTokens.length) return [];
  const scored = new Map();
  for (const company of companies) {
    for (const candidate of [company.name, company.oldName].filter(Boolean)) {
      const candidateTokens = tokensOf(candidate);
      let best = Infinity;
      for (const q of queryTokens) {
        for (const c of candidateTokens) {
          if (c.length >= 3) best = Math.min(best, editDistance(q, c, 3));
        }
      }
      if (best <= 3 && (!scored.has(candidate) || scored.get(candidate) > best)) {
        scored.set(candidate, best);
      }
    }
  }
  return [...scored.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => name);
}

export function applyFilters(companies, { status = "All", state = "All", type = "All" } = {}) {
  return companies.filter(
    (company) =>
      (status === "All" || !status || company.status === status) &&
      (state === "All" || !state || company.state === state) &&
      (type === "All" || !type || company.type === type),
  );
}

export function sortCompanies(companies, sortBy = "relevance") {
  const list = [...companies];
  if (sortBy === "newest") list.sort((a, b) => b.incorporated.localeCompare(a.incorporated));
  else if (sortBy === "oldest") list.sort((a, b) => a.incorporated.localeCompare(b.incorporated));
  else if (sortBy === "name") list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

// One entry point the UI calls: classify -> search -> filter -> sort.
export function queryCompanies(
  companies,
  { query = "", status = "All", state = "All", type = "All", sort = "relevance" } = {},
) {
  const classified = classifyQuery(query);
  if (classified.kind === "invalid-cin") {
    // A partial company number is a valid search, not an error: only
    // complain about the format when nothing matches it at all.
    const partial = applyFilters(searchCompanies(companies, classified.query), { status, state, type });
    if (partial.length > 0) {
      return { results: sortCompanies(partial, sort), error: null, suggestions: [] };
    }
    return { results: [], error: "INVALID_CIN", suggestions: [] };
  }
  const searched = searchCompanies(companies, classified.query);
  const filtered = applyFilters(searched, { status, state, type });
  const results = sortCompanies(filtered, sort);
  return {
    results,
    error: null,
    suggestions: results.length === 0 ? didYouMean(companies, query) : [],
  };
}

export function uniqueValues(companies, field) {
  return [...new Set(companies.map((company) => company[field]))].sort((a, b) =>
    a.localeCompare(b),
  );
}

export function findByCIN(companies, cin) {
  const target = (cin ?? "").trim().toUpperCase();
  return companies.find((company) => company.cin === target) ?? null;
}

// Recent searches: newest first, no duplicates (case-insensitive), capped.
// Pure function — app.js owns the localStorage read/write around it.
export function addRecentSearch(recents, term, limit = 5) {
  const cleaned = (term ?? "").trim();
  if (!cleaned) return [...recents];
  const rest = recents.filter((item) => item.toLowerCase() !== cleaned.toLowerCase());
  return [cleaned, ...rest].slice(0, limit);
}

// CSV export of the currently filtered results, so a reviewer can take the
// list into a spreadsheet. Values with commas/quotes/newlines are quoted
// and inner quotes doubled, per RFC 4180.
export function companiesToCSV(companies) {
  const header = ["Name", "Old name", "Company number", "Status", "Type", "State", "Incorporated", "Paid-up capital (INR)"];
  const escapeCell = (value) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = companies.map((c) =>
    [c.name, c.oldName ?? "", c.cin, c.status, c.type, c.state, c.incorporated, c.paidUpCapital]
      .map(escapeCell)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

// Plain-English reason a result matched, shown as a badge on the card so
// the user can see *why* this company appeared (especially for typos and
// old names, where the connection is not obvious).
export function matchReason(company, rawQuery) {
  const query = (rawQuery ?? "").trim();
  if (!query) return null;
  switch (matchTier(company, query)) {
    case 0: return "Exact company number";
    case 2:
    case 4: return `Matched old name: ${company.oldName}`;
    case 5: return "Spelling-tolerant match";
    case 6: return `Old name, spelling-tolerant: ${company.oldName}`;
    case 7: return "Company number match";
    default: return null;
  }
}

// Companies a reviewer might confuse with this one: same full name first
// (true twins), then same first name-word. Used in the detail dialog.
export function similarCompanies(companies, company, limit = 5) {
  const firstWord = normalizeName(company.name).split(" ")[0];
  return companies
    .filter((other) => other.cin !== company.cin)
    .map((other) => ({
      other,
      score:
        other.name === company.name
          ? 0
          : normalizeName(other.name).split(" ")[0] === firstWord
            ? 1
            : 2,
    }))
    .filter((entry) => entry.score < 2)
    .sort((a, b) => a.score - b.score || a.other.state.localeCompare(b.other.state))
    .slice(0, limit)
    .map((entry) => entry.other);
}
