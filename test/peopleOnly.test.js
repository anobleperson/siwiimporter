// People-only import (FR20/FR21): exports with no Classes column, where
// every registrant is imported with a chosen boat type. Fixtures are
// synthetic (see CLAUDE.md's PII rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseJustGoFile, parseJustGoCsv, distinctTicketNames } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generatePeopleOnlyRows } from "../docs/js/transform.js";
import { allocateBibs } from "../docs/js/bibAllocation.js";

const examples = path.join(import.meta.dirname, "..", "examples");
const peopleOnlyCsv = readFileSync(path.join(examples, "Attendees - People Only Kayak Cross Example.csv"), "utf8");
const classesCsv = readFileSync(
  path.join(examples, "Attendees - SLA Broken Bridge Simple Slalom 23rd August.csv"),
  "utf8"
);

const config = (boatType, competitionYear = 2026) => ({ classes: CANONICAL_CLASSES, competitionYear, boatType });

function record(overrides) {
  return {
    firstName: "Given",
    lastName: "Family",
    dob: "1/1/2000",
    gender: "Male",
    country: "Australia",
    ticketName: "Race",
    organisation: "Derwent Canoe Club (CL000229)",
    classTokens: [],
    c2PartnerName: "",
    sourceRowIndex: 1,
    ...overrides,
  };
}

test("parseJustGoFile detects a missing Classes column", () => {
  assert.equal(parseJustGoFile(peopleOnlyCsv).hasClassColumn, false);
  assert.equal(parseJustGoFile(classesCsv).hasClassColumn, true);
});

test("parseJustGoFile reads ticket names and trims names; parseJustGoCsv still returns records", () => {
  const { records } = parseJustGoFile(peopleOnlyCsv);
  assert.equal(records.length, 5);
  assert.equal(records[3].firstName, "Person4FirstName");
  assert.equal(records[3].lastName, "Person4FamilyName");
  assert.deepEqual(distinctTicketNames(records), ["Kayak Cross Trial Race", "Spectator BBQ"]);
  assert.equal(parseJustGoCsv(peopleOnlyCsv).length, 5);
});

test("X1: everyone gets MX1/WX1, no category, one row each", () => {
  const { records } = parseJustGoFile(peopleOnlyCsv);
  const { rows, errors, warnings } = generatePeopleOnlyRows(records, config("X1"));
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(rows.length, 5);
  assert.deepEqual(
    rows.map((r) => r.classId),
    ["MX1", "MX1", "WX1", "MX1", "WX1"]
  );
  assert.ok(rows.every((r) => r.category === ""));
  assert.equal(rows[0].birthdate, "1979-07-05");
  assert.equal(rows[0].categoryAge, 47);
});

test("ticket filtering happens on the records passed in", () => {
  const { records } = parseJustGoFile(peopleOnlyCsv);
  const kept = records.filter((r) => r.ticketName !== "Spectator BBQ");
  const { rows } = generatePeopleOnlyRows(kept, config("X1"));
  assert.equal(rows.length, 4);
});

test("K1: category is computed from age", () => {
  const { rows, errors } = generatePeopleOnlyRows(
    [record({ dob: "29/10/2014", gender: "Female" }), record({ dob: "5/7/1979" })],
    config("K1")
  );
  assert.deepEqual(errors, []);
  assert.equal(rows[0].classId, "WK1");
  assert.equal(rows[0].category, "WK1U12");
  assert.equal(rows[1].category, "MK1VET");
});

test("None: Class and Category left blank, gender still carried", () => {
  const { rows, errors, warnings } = generatePeopleOnlyRows(
    [record({ gender: "Female" }), record({})],
    config("")
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(rows.map((r) => [r.classId, r.category, r.gender]), [
    ["", "", "W"],
    ["", "", "M"],
  ]);
});

test("unrecognized gender is a warning and leaves Class blank", () => {
  const { rows, errors, warnings } = generatePeopleOnlyRows([record({ gender: "" })], config("K1"));
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].field, "Gender");
  assert.equal(rows[0].classId, "");
  assert.equal(rows[0].category, "");
});

test("bad DOB: error when a category is needed, warning otherwise", () => {
  const k1 = generatePeopleOnlyRows([record({ dob: "not a date" })], config("K1"));
  assert.equal(k1.errors.length, 1);
  assert.equal(k1.errors[0].field, "DOB");
  assert.deepEqual([k1.rows[0].classId, k1.rows[0].birthdate, k1.rows[0].category], ["MK1", "", ""]);

  const x1 = generatePeopleOnlyRows([record({ dob: "not a date" })], config("X1"));
  assert.deepEqual(x1.errors, []);
  assert.equal(x1.warnings[0].field, "DOB");
  assert.equal(x1.rows[0].birthdate, "");
  assert.equal(x1.rows[0].categoryAge, null);
});

test("K1 age outside every category is an error but the row is still imported", () => {
  const { errors, rows } = generatePeopleOnlyRows([record({ dob: "1/1/1900" })], config("K1"));
  assert.equal(errors[0].field, "Category");
  assert.deepEqual([rows[0].classId, rows[0].category], ["MK1", ""]);
});

test("records with no name are skipped", () => {
  const { rows } = generatePeopleOnlyRows([record({ firstName: "", lastName: "" })], config("X1"));
  assert.equal(rows.length, 0);
});

test("bib allocation groups blank-Class rows by gender, women first", () => {
  const { rows } = generatePeopleOnlyRows(
    [
      record({ firstName: "Older", lastName: "Man", dob: "1/1/1980" }),
      record({ firstName: "Young", lastName: "Woman", dob: "1/1/2014", gender: "Female" }),
      record({ firstName: "Young", lastName: "Man", dob: "1/1/2012" }),
      record({ firstName: "No", lastName: "Gender", gender: "" }),
    ],
    config("")
  );
  const bibbed = allocateBibs(rows);
  assert.deepEqual(
    bibbed.map((r) => [`${r.givenName} ${r.familyName}`, r.bib]),
    [
      ["Young Woman", 1],
      ["Young Man", 5],
      ["Older Man", 6],
      ["No Gender", undefined],
    ]
  );
});

test("X1 with the Kayak Cross U15/Open split", () => {
  const records = [
    record({ firstName: "A", dob: "1/1/2011", gender: "Male" }), // 15
    record({ firstName: "B", dob: "1/1/2000", gender: "Female" }), // 26
  ];
  const { rows, errors } = generatePeopleOnlyRows(records, { ...config("X1"), splitKayakCrossU15: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    rows.map((r) => [r.givenName, r.classId, r.category]),
    [
      ["A", "MX1U15", "MX1U15"],
      ["B", "WX1", "WX1OPN"],
    ]
  );
});
