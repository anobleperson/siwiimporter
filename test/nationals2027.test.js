// 2027 Nationals JustGo layout: classes in "...Entry v2 - NGB:1. Events
// Entered" (column 38, not 44), and both the v1 and v2 entry forms' columns
// present. The fixture is synthetic (see CLAUDE.md's PII rule): the real
// export's header row with invented people.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseJustGoFile, findClassColumns, selectRepresentedClubs } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generateImportRows, canonicalizeEventToken, normalizeClassToken, isTeamEventToken } from "../docs/js/transform.js";

const csv = readFileSync(
  path.join(import.meta.dirname, "..", "examples", "Attendees - 2027 Age Nationals Example.csv"),
  "utf8"
);
const { records, hasClassColumn } = parseJustGoFile(csv);
const byName = (first) => records.find((r) => r.firstName === first);

test("finds the v2 Events Entered column ahead of the v1 ones", () => {
  const header = csv.split("\r\n")[0].split(",");
  const columns = findClassColumns(header);
  assert.equal(columns[0], 38);
  assert.ok(columns.length >= 2);
  assert.equal(hasClassColumn, true);
});

test("a row answering both form versions reads the v2 answers", () => {
  const jo = byName("Jo");
  assert.deepEqual(jo.classTokens, ["K1", "C1", "C2", "Kayak Cross", "K1 Teams"]);
  assert.equal(jo.c2PartnerName, "Sam Jones");
  assert.deepEqual(jo.teamMemberNotes, ["Kim Lee"]);
});

test("a row answering only the v1 form falls back to it", () => {
  assert.deepEqual(byName("Alex").classTokens, ["Men's K1", "Men's Kayak Cross"]);
});

test("v1 gendered event names map onto the usual class suffixes", () => {
  const canon = (t) => canonicalizeEventToken(normalizeClassToken(t));
  assert.equal(canon("Women's K1"), "K1");
  assert.equal(canon("Men's Kayak Cross"), "X1");
  assert.equal(canon("Mixed C2"), "C2");
  assert.equal(isTeamEventToken(normalizeClassToken("Teams Event")), true);
  assert.equal(isTeamEventToken(normalizeClassToken("C1 Teams")), true);
});

test("imports the 2027 file end to end", () => {
  const { rows, errors, warnings } = generateImportRows(records, {
    classes: CANONICAL_CLASSES,
    competitionYear: 2027,
  });
  assert.deepEqual(errors, []);

  const summary = rows.map((r) => `${r.givenName} ${r.classId}${r.givenName2 ? ` + ${r.givenName2}` : ""}`);
  assert.deepEqual(summary, [
    "Jo WK1",
    "Jo WC1",
    "Jo XC2 + Sam",
    "Jo WX1",
    "Alex MK1",
    "Alex MX1",
    "Kim WK1",
  ]);

  const skipped = warnings.filter((w) => w.field === "Class").map((w) => `${w.person}: ${w.derivedValue}`);
  assert.deepEqual(skipped, [
    "Jo Citizen: K1 Teams",
    "Sam Jones: Canoe Freestyle - Jam Session",
    "Kim Lee: K1 Teams",
  ]);
});

test("placeholder C2 partner names count as no partner", () => {
  const base = { lastName: "Citizen", dob: "1/1/2010", gender: "Female", country: "Australia", organisation: "", classTokens: ["C2"] };
  for (const placeholder of ["TBC", "tba", "To be confirmed", "Unkown at this stage", "N/A", "?"]) {
    const jo = { ...base, firstName: "Jo", c2PartnerName: placeholder, sourceRowIndex: 1 };
    const { rows, errors } = generateImportRows([jo], { classes: CANONICAL_CLASSES, competitionYear: 2027 });
    assert.equal(rows[0].givenName2, "", placeholder);
    assert.equal(rows[0].familyName2, "", placeholder);
    assert.match(errors[0].message, /only ".*" was given as the partner; imported without a partner/, placeholder);
  }
});

test("the representing-club answer picks one club for multi-club members", () => {
  const pick = (org, answer) => {
    const { segments, status } = selectRepresentedClubs(org, answer);
    return `${status}: ${segments.map((s) => s.clubId).join(",")}`;
  };
  const twoClubs = "River Canoe Club of NSW Inc (CL000292),Western Sydney Whitewater Club (CL000350)";
  assert.equal(pick(twoClubs, "WSWC"), "picked: CL000350"); // abbreviation
  assert.equal(pick(twoClubs, "wswc"), "picked: CL000350");
  assert.equal(pick(twoClubs, "Western Sydney Whitewater club "), "picked: CL000350"); // name
  assert.equal(pick(twoClubs, "RCCN"), "picked: CL000292");
  assert.equal(pick(twoClubs, "WSCC"), "picked: CL000350"); // known misspelling
  assert.equal(pick(twoClubs, "WSXC"), "unmatched: CL000292,CL000350"); // typo: keep both
  assert.equal(pick(twoClubs, ""), "none: CL000292,CL000350");
  assert.equal(pick(twoClubs, "Canoe Club"), "unmatched: CL000292,CL000350"); // too generic
  assert.equal(pick(twoClubs, "RCCN / WSWC"), "ambiguous: CL000292,CL000350");

  const vic = "Melbourne Canoe Club (CL000270),X Yarra Valley Kayaking Incorporated (CL000329)";
  assert.equal(pick(vic, "State team / MCC"), "picked: CL000270"); // one piece matches
  assert.equal(pick("Illawarra Canoe Club Inc. (CL000248),Western Sydney Whitewater Club (CL000350)", "Illawarra"), "picked: CL000248");
  // Single-club members are never changed, whatever they wrote.
  assert.equal(pick("Western Sydney Whitewater Club (CL000350)", "Penrith"), "single: CL000350");
});

test("2027 file: club comes from the representing answer, with a warning when it can't", () => {
  const { rows, warnings } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027 });
  const clubOf = (first) => rows.find((r) => r.givenName === first).club;
  assert.equal(clubOf("Jo"), "TCC-309");
  assert.equal(clubOf("Kim"), "DCC,TCC-311");
  const clubWarnings = warnings.filter((w) => w.field === "Club");
  assert.equal(clubWarnings.length, 1); // once per paddler, not per class row
  assert.match(clubWarnings[0].message, /\("Somewhere Else"\) doesn't match any of their club memberships; all clubs listed \(DCC,TCC-311\)/);
});
