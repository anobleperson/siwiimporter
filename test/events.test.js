// Event-name tokens used by the Tas State Champs form ("Kayak Cross",
// "Wildwater Event", "K1 Teams Event") and the header-located C2 partner
// column. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJustGoCsv } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generateImportRows } from "../docs/js/transform.js";

// 44 leading columns, matching the stable JustGo layout up to the class column.
function header(extra) {
  const cols = Array.from({ length: 44 }, (_, i) => `Col${i}`);
  Object.assign(cols, { 0: "FirstName", 1: "LastName", 3: "DOB", 6: "Gender", 10: "Country", 35: "Organisation" });
  return [...cols, ...extra];
}

function row(first, last, dob, gender, events, extra) {
  const cols = Array.from({ length: 44 }, () => "");
  Object.assign(cols, { 0: first, 1: last, 3: dob, 6: gender, 10: "Australia", 35: "Test Club" });
  return [...cols, events, ...extra];
}

const toCsv = (rows) => rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");

const STATE_CHAMPS_HEADER = header([
  "Champs - Club:Events Entered",
  "Champs - Club:C2 Partners name - if applicable:",
  "Champs - Club:K1 Team Members Name (1) - If applicable:",
  "Champs - Club:K1 Team Members Name (2) - If applicable:",
]);

function run(rows) {
  const records = parseJustGoCsv(toCsv([STATE_CHAMPS_HEADER, ...rows]));
  return generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2026 });
}

test("C2 partner column is found by header text, not a fixed position", () => {
  const { rows, errors } = run([
    row("Al", "Able", "1/1/2010", "Male", "C2", ["Bo Baker", "", ""]),
    row("Bo", "Baker", "1/1/2011", "Male", "C2", ["Al Able", "", ""]),
  ]);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classId, "MC2");
  assert.equal(rows[0].givenName2, "Bo");
});

test("Kayak Cross maps to MX1/WX1 and Wildwater Event to MWC/WWC", () => {
  const { rows, errors } = run([
    row("Al", "Able", "1/1/1990", "Male", "K1|Kayak Cross|Wildwater Event", ["", "", ""]),
    row("Cy", "Cole", "1/1/1990", "Female", "Kayak Cross|Wildwater Event", ["", "", ""]),
  ]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    rows.map((r) => [r.givenName, r.classId, r.category]),
    [
      ["Al", "MK1", "MK1MAS"],
      ["Al", "MX1", ""],
      ["Al", "MWC", ""],
      ["Cy", "WX1", ""],
      ["Cy", "WWC", ""],
    ]
  );
});

test("team events are skipped with a warning listing the given team members", () => {
  const { rows, errors, warnings } = run([
    row("Al", "Able", "1/1/1990", "Male", "K1|K1 Teams Event", ["", "Bo Baker", "TBC"]),
    row("Cy", "Cole", "1/1/1990", "Female", "C1 Teams Event", ["", "", ""]),
  ]);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map((r) => r.classId), ["MK1"]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0].message, /"K1 Teams Event" not imported.*"Bo Baker", "TBC"/);
  assert.match(warnings[1].message, /"C1 Teams Event" not imported/);
});
