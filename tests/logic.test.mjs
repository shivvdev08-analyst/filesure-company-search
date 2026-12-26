// Unit tests for the pure search logic. Run with:  node --test
// (No test framework to install — node:test is built into Node.)

import { test } from "node:test";
import assert from "node:assert/strict";

import { companies } from "../data.js";
import {
  isValidCIN,
  classifyQuery,
  searchCompanies,
  getSuggestions,
  applyFilters,
  sortCompanies,
  queryCompanies,
  uniqueValues,
  findByCIN,
} from "../logic.js";

const bluepeak = companies.find((c) => c.name.startsWith("Bluepeak"));

test("supplied dataset has 600 companies, each with a valid-format CIN", () => {
  assert.equal(companies.length, 600);
  for (const company of companies) {
    assert.ok(isValidCIN(company.cin), `bad CIN format: ${company.cin}`);
    assert.ok(company.name && company.state && company.status, `${company.cin} missing fields`);
  }
  assert.equal(new Set(companies.map((c) => c.cin)).size, 600, "CINs must be unique");
});

test("isValidCIN accepts a real-format CIN and rejects malformed ones", () => {
  assert.equal(isValidCIN("U72900KA2018PTC100137"), true);
  assert.equal(isValidCIN("u72900ka2018ptc100137"), true); // case-insensitive
  assert.equal(isValidCIN("U72900KA2018PTC10013"), false); // too short
  assert.equal(isValidCIN("X72900KA2018PTC100137"), false); // must start L or U
  assert.equal(isValidCIN("Bluepeak Software"), false);
  assert.equal(isValidCIN(""), false);
});

test("exact CIN match ranks first", () => {
  const results = searchCompanies(companies, bluepeak.cin);
  assert.equal(results[0].cin, bluepeak.cin);
  assert.equal(results.length, 1);
});

test("ranking: name starts-with beats name contains", () => {
  // "Zenith" starts one name; "zen" is contained in others only via starts-with too,
  // so use a crafted pair to prove the ordering rule directly.
  const sample = [
    { name: "Apex Zenith Traders Private Limited", cin: "U00000MH2000PTC000001" },
    { name: "Zenith Auto Components Limited", cin: "U00000MH2000PTC000002" },
  ];
  const results = searchCompanies(sample, "zenith");
  assert.equal(results[0].name, "Zenith Auto Components Limited");
  assert.equal(results[1].name, "Apex Zenith Traders Private Limited");
});

test("name search is case-insensitive and matches substrings", () => {
  const results = searchCompanies(companies, "software");
  assert.ok(results.some((c) => c.name.startsWith("Bluepeak")));
  assert.deepEqual(
    searchCompanies(companies, "BLUEPEAK").map((c) => c.cin),
    searchCompanies(companies, "bluepeak").map((c) => c.cin),
  );
});

test("partial CIN prefix search finds the company", () => {
  const results = searchCompanies(companies, bluepeak.cin.slice(0, 12));
  assert.ok(results.some((c) => c.cin === bluepeak.cin));
});

test("empty query returns the whole register (browse mode)", () => {
  assert.equal(searchCompanies(companies, "").length, companies.length);
  assert.equal(queryCompanies(companies, {}).results.length, companies.length);
});

test("no match returns an empty result, not an error", () => {
  const outcome = queryCompanies(companies, { query: "zzzznotacompany" });
  assert.deepEqual(outcome.results, []);
  assert.equal(outcome.error, null);
});

test("malformed CIN gives INVALID_CIN error state", () => {
  assert.equal(classifyQuery("U72900KA2018PTC123").kind, "invalid-cin"); // too short
  assert.equal(classifyQuery(bluepeak.cin).kind, "cin");
  assert.equal(classifyQuery("Bluepeak").kind, "name");
  const outcome = queryCompanies(companies, { query: "U72900KA2018PTC123" });
  assert.equal(outcome.error, "INVALID_CIN");
  assert.deepEqual(outcome.results, []);
});

test("filters combine with AND (status + state + type)", () => {
  const results = applyFilters(companies, {
    status: "Active",
    state: "Maharashtra",
    type: "Private Limited",
  });
  assert.ok(results.length > 0);
  for (const c of results) {
    assert.equal(c.status, "Active");
    assert.equal(c.state, "Maharashtra");
    assert.equal(c.type, "Private Limited");
  }
  // Adding a filter can only narrow (or keep) the result set.
  const statusOnly = applyFilters(companies, { status: "Active" });
  assert.ok(results.length <= statusOnly.length);
});

test("search + filters together: queryCompanies applies both", () => {
  const outcome = queryCompanies(companies, {
    query: "private limited",
    status: "Strike Off",
  });
  assert.equal(outcome.error, null);
  assert.ok(outcome.results.length > 0);
  for (const c of outcome.results) assert.equal(c.status, "Strike Off");
});

test("sort by incorporation date newest/oldest and by name", () => {
  const newest = sortCompanies(companies, "newest");
  const oldest = sortCompanies(companies, "oldest");
  assert.equal(newest[0].incorporated, [...companies].sort((a, b) =>
    b.incorporated.localeCompare(a.incorporated))[0].incorporated);
  assert.equal(oldest[0].incorporated, [...companies].sort((a, b) =>
    a.incorporated.localeCompare(b.incorporated))[0].incorporated);
  const byName = sortCompanies(companies, "name");
  assert.deepEqual(byName.map((c) => c.name), [...byName.map((c) => c.name)].sort());
  // Sorting must not mutate the original array.
  assert.notEqual(newest, companies);
});

test("suggestions are capped and ranked like search", () => {
  const suggestions = getSuggestions(companies, "private", 5);
  assert.equal(suggestions.length, 5);
  assert.deepEqual(getSuggestions(companies, ""), []);
});

test("uniqueValues feeds the filter dropdowns; findByCIN finds one company", () => {
  assert.deepEqual(uniqueValues(companies, "status"), [
    "Active",
    "Amalgamated",
    "Strike Off",
    "Under Liquidation",
  ]);
  assert.equal(findByCIN(companies, bluepeak.cin.toLowerCase()).name, bluepeak.name);
  assert.equal(findByCIN(companies, "U00000MH2000PTC999999"), null);
});

import { addRecentSearch, companiesToCSV } from "../logic.js";

test("recent searches: newest first, deduplicated, capped at 5", () => {
  let recents = [];
  for (const term of ["Bluepeak", "solar", "Bluepeak", "fintech", "agro", "health", "logistics"]) {
    recents = addRecentSearch(recents, term);
  }
  assert.deepEqual(recents, ["logistics", "health", "agro", "fintech", "Bluepeak"]);
  assert.deepEqual(addRecentSearch(recents, "   "), recents);
});

test("CSV export: header, one row per company, quoting when needed", () => {
  const csv = companiesToCSV([
    { name: 'Acme, "Best" Ltd', oldName: "", cin: "U72900KA2018PTC100137", status: "Active", type: "Private Limited", state: "Karnataka", incorporated: "2018-04-12", paidUpCapital: 100000 },
  ]);
  const lines = csv.split("\n");
  assert.equal(lines[0], "Name,Old name,Company number,Status,Type,State,Incorporated,Paid-up capital (INR)");
  assert.ok(lines[1].startsWith('"Acme, ""Best"" Ltd",,U72900KA2018PTC100137,Active,'));
});


import { matchedViaOldName, didYouMean } from "../logic.js";

test("brief: spelling mistakes still find the company", () => {
  assert.ok(searchCompanies(companies, "Bluepeck").some((c) => c.name.startsWith("Bluepeak")));
  assert.ok(searchCompanies(companies, "Manthan Logistcs").some((c) => c.name.includes("Manthan Logistics")));
});

test("brief: old name finds the company under its current name", () => {
  const results = searchCompanies(companies, "Everline Foods");
  assert.equal(results[0].name, "Quillon Agro India Private Limited");
  assert.equal(matchedViaOldName(results[0], "Everline Foods"), true);
  // Even with a typo in the old name and Pvt Ltd written differently.
  assert.ok(searchCompanies(companies, "Everlien Foods Private Limited")
    .some((c) => c.name.startsWith("Quillon Agro")));
});

test("brief: near-twin companies all appear, separable by state/number", () => {
  const twins = searchCompanies(companies, "Manthan Logistics Private Limited")
    .filter((c) => c.name === "Manthan Logistics Private Limited");
  assert.ok(twins.length >= 3, `expected several twins, got ${twins.length}`);
  assert.equal(new Set(twins.map((c) => c.cin)).size, twins.length);
});

test("brief: partial company number searches instead of erroring", () => {
  const outcome = queryCompanies(companies, { query: bluepeak.cin.slice(0, 6) });
  assert.equal(outcome.error, null);
  assert.ok(outcome.results.some((c) => c.cin === bluepeak.cin));
});

test("brief: empty state offers did-you-mean suggestions", () => {
  const outcome = queryCompanies(companies, { query: "Bluepeckk Agroo" });
  if (outcome.results.length === 0) {
    assert.ok(outcome.suggestions.length > 0);
  }
  assert.ok(didYouMean(companies, "Bluepeck").length > 0);
});

import { matchReason, similarCompanies } from "../logic.js";

test("match reason explains typo and old-name matches in plain words", () => {
  const quillon = companies.find((c) => c.oldName.startsWith("Everline"));
  assert.match(matchReason(quillon, "Everline Foods"), /Matched old name/);
  const bluepeakCo = companies.find((c) => c.name.startsWith("Bluepeak"));
  assert.equal(matchReason(bluepeakCo, "Bluepeck"), "Spelling-tolerant match");
  assert.equal(matchReason(bluepeakCo, bluepeakCo.cin), "Exact company number");
  assert.equal(matchReason(bluepeakCo, ""), null);
});

test("similar companies puts same-name twins first", () => {
  const manthan = companies.find((c) => c.name === "Manthan Logistics Private Limited");
  const similar = similarCompanies(companies, manthan);
  assert.ok(similar.length > 0);
  assert.equal(similar[0].name, "Manthan Logistics Private Limited");
  assert.ok(similar.every((c) => c.cin !== manthan.cin));
});
