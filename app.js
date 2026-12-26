// app.js — browser UI for Company Search.
//
// All searching/filtering/sorting lives in logic.js (pure, unit-tested).
// This file only: reads the inputs, debounces typing, renders results and
// the detail dialog, and handles keyboard/mouse interaction.

import { companies } from "./data.js";
import { queryCompanies, getSuggestions, uniqueValues, findByCIN, addRecentSearch, companiesToCSV, matchReason, similarCompanies } from "./logic.js";

const els = {
  input: document.querySelector("#search-input"),
  clearBtn: document.querySelector("#clear-search"),
  suggestions: document.querySelector("#suggestions"),
  status: document.querySelector("#filter-status"),
  state: document.querySelector("#filter-state"),
  type: document.querySelector("#filter-type"),
  sort: document.querySelector("#sort-select"),
  reset: document.querySelector("#reset-filters"),
  emptyReset: document.querySelector("#empty-reset"),
  count: document.querySelector("#result-count"),
  results: document.querySelector("#results"),
  empty: document.querySelector("#empty-state"),
  error: document.querySelector("#error-state"),
  loading: document.querySelector("#loading-state"),
  dialog: document.querySelector("#detail-dialog"),
  detailTitle: document.querySelector("#detail-title"),
  detailCin: document.querySelector("#detail-cin"),
  detailBody: document.querySelector("#detail-body"),
  detailClose: document.querySelector("#detail-close"),
  exportCsv: document.querySelector("#export-csv"),
  copyCin: document.querySelector("#copy-cin"),
  recentWrap: document.querySelector("#recent-searches"),
  recentChips: document.querySelector("#recent-chips"),
  recentClear: document.querySelector("#recent-clear"),
};

let currentResults = [];
const compareSet = new Set();
let currentCin = "";

// ---------- small helpers ----------

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

// ₹ formatting Indian users read quickly: lakh / crore.
function formatINR(amount) {
  if (amount >= 1e7) return `₹${(amount / 1e7).toFixed(amount % 1e7 === 0 ? 0 : 2)} crore`;
  if (amount >= 1e5) return `₹${(amount / 1e5).toFixed(amount % 1e5 === 0 ? 0 : 1)} lakh`;
  return `₹${amount.toLocaleString("en-IN")}`;
}

function formatDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  });
}

function statusClass(status) {
  return `status-${status.toLowerCase().replace(/\s+/g, "-")}`;
}

// Debounce: wait until the user pauses typing before searching, so we do
// not re-render on every single keystroke.
function debounce(fn, waitMs) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}

// ---------- filters ----------

function fillFilter(select, values, allLabel) {
  select.innerHTML =
    `<option value="All">${escapeHtml(allLabel)}</option>` +
    values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
}

fillFilter(els.status, uniqueValues(companies, "status"), "All statuses");
fillFilter(els.state, uniqueValues(companies, "state"), "All states");
fillFilter(els.type, uniqueValues(companies, "type"), "All types");

document.querySelector("#stats-strip").textContent =
  `${companies.length} companies · ${companies.filter((c) => c.oldName).length} with an old name · ` +
  `${uniqueValues(companies, "state").length} states · ${companies.filter((c) => c.status === "Active").length} active`;

// ---------- rendering ----------

function renderResults({ results, error, suggestions = [] }) {
  currentResults = error ? [] : results;
  els.exportCsv.disabled = currentResults.length === 0;
  els.loading.hidden = true;
  els.error.hidden = error !== "INVALID_CIN";
  els.empty.hidden = !(error === null && results.length === 0);
  els.results.innerHTML = "";

  if (error === "INVALID_CIN") {
    els.count.textContent = "";
    return;
  }

  els.count.textContent =
    results.length === 1
      ? "1 company found"
      : `${results.length} companies found`;

  renderDidYouMean(suggestions);
  const query = els.input.value;
  els.results.innerHTML = results
    .map(
      (c) => `
      <li>
        <button type="button" class="result-card" data-cin="${escapeHtml(c.cin)}"
                aria-label="View details for ${escapeHtml(c.name)}">
          <span class="result-top">
            <span>
              <span class="result-name">${escapeHtml(c.name)}</span>
              <span class="result-cin">${escapeHtml(c.cin)}</span>
            </span>
            <span class="status-pill ${statusClass(c.status)}">${escapeHtml(c.status)}</span>
          </span>
          ${matchReason(c, query) ? `<span class="old-name">${escapeHtml(matchReason(c, query))}</span>` : c.oldName ? `<span class="old-name">Formerly: ${escapeHtml(c.oldName)}</span>` : ""}
          <span class="result-meta">
            <span>${escapeHtml(c.state)}</span>
            <span>Incorporated ${formatDate(c.incorporated)}</span>
            <span>Paid-up capital ${formatINR(c.paidUpCapital)}</span>
            <span>${escapeHtml(c.type)}</span>
          </span>
        </button>
        <button type="button" class="compare-btn" data-compare="${escapeHtml(c.cin)}"
                aria-pressed="${compareSet.has(c.cin)}">${compareSet.has(c.cin) ? "✓ In compare" : "+ Compare"}</button>
      </li>`,
    )
    .join("");
}

function runSearch({ showLoading = false } = {}) {
  const doRender = () => {
    const outcome = queryCompanies(companies, {
      query: els.input.value,
      status: els.status.value,
      state: els.state.value,
      type: els.type.value,
      sort: els.sort.value,
    });
    renderResults(outcome);
  };

  if (showLoading) {
    // Brief skeleton so the loading state is real and visible, the same
    // state a network-backed version would show while the API responds.
    els.loading.hidden = false;
    els.results.innerHTML = "";
    els.empty.hidden = true;
    els.error.hidden = true;
    setTimeout(doRender, 220);
  } else {
    doRender();
  }
}

// ---------- suggestions dropdown ----------

let activeSuggestion = -1;

function hideSuggestions() {
  els.suggestions.hidden = true;
  els.suggestions.innerHTML = "";
  els.input.setAttribute("aria-expanded", "false");
  els.input.removeAttribute("aria-activedescendant");
  activeSuggestion = -1;
}

function showSuggestions() {
  const items = getSuggestions(companies, els.input.value);
  if (items.length === 0) {
    hideSuggestions();
    return;
  }
  els.suggestions.innerHTML = items
    .map(
      (c, i) => `
      <li id="suggestion-${i}" role="option" aria-selected="false" data-cin="${escapeHtml(c.cin)}">
        <span class="suggestion-name">${escapeHtml(c.name)}</span>
        <span class="suggestion-cin">${escapeHtml(c.state)} · ${escapeHtml(c.cin)}</span>
      </li>`,
    )
    .join("");
  els.suggestions.hidden = false;
  els.input.setAttribute("aria-expanded", "true");
  activeSuggestion = -1;
}

function setActiveSuggestion(index) {
  const options = [...els.suggestions.children];
  if (options.length === 0) return;
  activeSuggestion = (index + options.length) % options.length;
  options.forEach((option, i) =>
    option.setAttribute("aria-selected", String(i === activeSuggestion)),
  );
  els.input.setAttribute("aria-activedescendant", `suggestion-${activeSuggestion}`);
}

function chooseSuggestion(cin) {
  hideSuggestions();
  openDetail(cin);
}

els.suggestions.addEventListener("mousedown", (event) => {
  const item = event.target.closest("li[data-cin]");
  if (item) chooseSuggestion(item.dataset.cin);
});

// ---------- detail dialog ----------

function openDetail(cin) {
  const c = findByCIN(companies, cin);
  if (!c) return;
  currentCin = c.cin;
  els.copyCin.textContent = "Copy CIN";
  saveRecentSearch(els.input.value.trim() || c.name);
  els.detailTitle.textContent = c.name;
  els.detailCin.textContent = `CIN ${c.cin}`;
  els.detailBody.innerHTML = `
    <dl class="detail-grid">
      <div><dt>Status</dt><dd><span class="status-pill ${statusClass(c.status)}">${escapeHtml(c.status)}</span></dd></div>
      <div><dt>Company type</dt><dd>${escapeHtml(c.type)}</dd></div>
      <div><dt>State</dt><dd>${escapeHtml(c.state)}</dd></div>
      <div><dt>Incorporated</dt><dd>${formatDate(c.incorporated)}</dd></div>
      <div><dt>Paid-up capital</dt><dd>${formatINR(c.paidUpCapital)}</dd></div>
      <div><dt>Company number</dt><dd class="mono">${escapeHtml(c.cin)}</dd></div>
      ${c.oldName ? `<div><dt>Old name</dt><dd>${escapeHtml(c.oldName)}</dd></div>` : ""}
    </dl>
    <p class="detail-note">Same-name companies are told apart by state, incorporation date,
    paid-up capital and company number — check those before acting on a record.</p>
    ${similarCompanies(companies, c).length ? `<div class="detail-section">
      <h3>Similar companies — do not confuse them</h3>
      <div class="similar-list">${similarCompanies(companies, c).map((o) =>
        `<button type="button" class="recent-chip" data-similar="${escapeHtml(o.cin)}">${escapeHtml(o.name)} · ${escapeHtml(o.state)}</button>`).join("")}</div>
    </div>` : ""}`;
  if (typeof els.dialog.showModal === "function") {
    els.dialog.showModal();
  } else {
    els.dialog.setAttribute("open", "");
  }
  els.detailClose.focus();
}

els.detailClose.addEventListener("click", () => els.dialog.close());
els.dialog.addEventListener("click", (event) => {
  // Click on the backdrop (the dialog element itself) closes it.
  if (event.target === els.dialog) els.dialog.close();
});
els.results.addEventListener("click", (event) => {
  const card = event.target.closest("[data-cin]");
  if (card) openDetail(card.dataset.cin);
});

// ---------- events ----------

const debouncedSearch = debounce(() => {
  showSuggestions();
  runSearch();
}, 200);

els.input.addEventListener("input", () => {
  els.clearBtn.hidden = els.input.value.length === 0;
  debouncedSearch();
});

els.input.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" && !els.suggestions.hidden) {
    event.preventDefault();
    setActiveSuggestion(activeSuggestion + 1);
  } else if (event.key === "ArrowUp" && !els.suggestions.hidden) {
    event.preventDefault();
    setActiveSuggestion(activeSuggestion - 1);
  } else if (event.key === "Enter" && activeSuggestion >= 0) {
    event.preventDefault();
    const item = els.suggestions.children[activeSuggestion];
    if (item) chooseSuggestion(item.dataset.cin);
  } else if (event.key === "Escape") {
    hideSuggestions();
  }
});

els.input.addEventListener("blur", () => setTimeout(hideSuggestions, 120));
els.input.addEventListener("focus", () => {
  if (els.input.value.trim()) showSuggestions();
});

els.clearBtn.addEventListener("click", () => {
  els.input.value = "";
  els.clearBtn.hidden = true;
  hideSuggestions();
  runSearch();
  els.input.focus();
});

for (const select of [els.status, els.state, els.type, els.sort]) {
  select.addEventListener("change", () => runSearch({ showLoading: true }));
}

function resetAll() {
  els.input.value = "";
  els.clearBtn.hidden = true;
  els.status.value = "All";
  els.state.value = "All";
  els.type.value = "All";
  els.sort.value = "relevance";
  hideSuggestions();
  runSearch({ showLoading: true });
}

els.reset.addEventListener("click", resetAll);
els.emptyReset.addEventListener("click", resetAll);


// ---------- recent searches, CSV export, copy CIN ----------

const RECENT_KEY = "company-search-recents";

function loadRecents() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; }
}

function renderRecents() {
  const recents = loadRecents();
  els.recentWrap.hidden = recents.length === 0;
  els.recentChips.innerHTML = recents
    .map((term) => `<button type="button" class="recent-chip" data-term="${escapeHtml(term)}">${escapeHtml(term)}</button>`)
    .join("");
}

function saveRecentSearch(term) {
  const cleaned = (term ?? "").trim();
  if (cleaned.length < 3) return;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(addRecentSearch(loadRecents(), cleaned))); } catch {}
  renderRecents();
}

els.recentChips.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-term]");
  if (!chip) return;
  els.input.value = chip.dataset.term;
  els.clearBtn.hidden = false;
  runSearch({ showLoading: true });
});

els.recentClear.addEventListener("click", () => {
  try { localStorage.removeItem(RECENT_KEY); } catch {}
  renderRecents();
});

els.exportCsv.addEventListener("click", () => {
  const blob = new Blob([companiesToCSV(currentResults)], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "company-search-results.csv";
  link.click();
  URL.revokeObjectURL(url);
});

els.copyCin.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(currentCin);
    els.copyCin.textContent = "Copied";
  } catch {
    els.copyCin.textContent = currentCin;
  }
});

// "Did you mean" chips inside the empty state.
function renderDidYouMean(suggestions) {
  const box = document.querySelector("#did-you-mean");
  if (!box) return;
  box.innerHTML = suggestions.length
    ? `<p>Did you mean:</p>` + suggestions.map((name) =>
        `<button type="button" class="recent-chip" data-term="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("")
    : "";
}

document.querySelector("#did-you-mean")?.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-term]");
  if (!chip) return;
  els.input.value = chip.dataset.term;
  els.clearBtn.hidden = false;
  runSearch({ showLoading: true });
});


// ---------- try-it chips, compare tray, "/" shortcut ----------

document.querySelector(".try-row")?.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-try]");
  if (!chip) return;
  els.input.value = chip.dataset.try;
  els.clearBtn.hidden = false;
  hideSuggestions();
  runSearch({ showLoading: true });
  els.input.focus();
});

const compareTray = document.querySelector("#compare-tray");
const compareLabel = document.querySelector("#compare-label");
const compareOpen = document.querySelector("#compare-open");
const compareDialog = document.querySelector("#compare-dialog");

function renderCompareTray() {
  compareTray.hidden = compareSet.size === 0;
  compareLabel.textContent = `${compareSet.size} selected for compare (max 3)`;
  compareOpen.disabled = compareSet.size < 2;
}

els.results.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-compare]");
  if (!btn) return;
  const cin = btn.dataset.compare;
  if (compareSet.has(cin)) compareSet.delete(cin);
  else if (compareSet.size < 3) compareSet.add(cin);
  btn.textContent = compareSet.has(cin) ? "✓ In compare" : "+ Compare";
  btn.setAttribute("aria-pressed", String(compareSet.has(cin)));
  renderCompareTray();
});

document.querySelector("#compare-clear").addEventListener("click", () => {
  compareSet.clear();
  renderCompareTray();
  runSearch();
});

compareOpen.addEventListener("click", () => {
  const chosen = [...compareSet].map((cin) => findByCIN(companies, cin)).filter(Boolean);
  const row = (label, fn) => `<tr><th>${label}</th>${chosen.map((c) => `<td>${fn(c)}</td>`).join("")}</tr>`;
  document.querySelector("#compare-body").innerHTML = `
    <div class="compare-scroll"><table class="compare-table">
      ${row("", (c) => `<strong>${escapeHtml(c.name)}</strong>`)}
      ${row("Status", (c) => escapeHtml(c.status))}
      ${row("State", (c) => escapeHtml(c.state))}
      ${row("Incorporated", (c) => formatDate(c.incorporated))}
      ${row("Paid-up capital", (c) => formatINR(c.paidUpCapital))}
      ${row("Old name", (c) => escapeHtml(c.oldName || "—"))}
      ${row("Company number", (c) => `<span class="mono">${escapeHtml(c.cin)}</span>`)}
    </table></div>`;
  compareDialog.showModal();
});

document.querySelector("#compare-close").addEventListener("click", () => compareDialog.close());

els.detailBody.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-similar]");
  if (chip) openDetail(chip.dataset.similar);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
    event.preventDefault();
    els.input.focus();
  }
});

renderRecents();

// First paint: show the full sample register with the loading skeleton.
runSearch({ showLoading: true });
