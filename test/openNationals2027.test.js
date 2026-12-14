// 2027 Open Nationals JustGo layout: the class question is worded "Please
// select the Canoe Slalom events you with to " (column 45), and column 44 is
// a Yes/No compliance answer. Synthetic fixture: the real export's header
// row with invented people.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseJustGoFile, findClassColumns, findC2PartnerColumns } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generateImportRows } from "../docs/js/transform.js";

const csv = readFileSync(
  path.join(import.meta.dirname, "..", "examples", "Attendees - 2027 Open Nationals Example.csv"),
  "utf8"
);
const header = csv.split("\r\n")[0].split(",");

test("finds the Open form's event question, not the compliance Yes/No", () => {
  assert.equal(findClassColumns(header)[0], 45);
});

test("doesn't take column 44 or 49 on position alone", () => {
  const columns = Array.from({ length: 60 }, (_, i) => `Question ${i}`);
  assert.deepEqual(findClassColumns(columns), []);
  assert.deepEqual(findC2PartnerColumns(header), []);
});

test("imports the Open file end to end", () => {
  const { records, hasClassColumn } = parseJustGoFile(csv);
  assert.equal(hasClassColumn, true);
  assert.equal(records[0].c2PartnerName, "");
  const { rows, errors } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027 });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    rows.map((r) => `${r.givenName} ${r.classId}`),
    ["Jo WC1", "Jo WK1", "Jo WX1", "Sam MK1"]
  );
});

test("extra ticket rows for one paddler don't make a C2 partner ambiguous", () => {
  const base = { dob: "1/1/2010", gender: "Female", country: "Australia", organisation: "", classTokens: [] };
  const records = [
    { ...base, firstName: "Jo", lastName: "Citizen", classTokens: ["C2"], c2PartnerName: "Kim Lee" },
    { ...base, firstName: "Kim", lastName: "Lee" }, // camping ticket
    { ...base, firstName: "Kim", lastName: "Lee", classTokens: ["C2"], c2PartnerName: "Jo Citizen" },
    { ...base, firstName: "Kim", lastName: "Lee" }, // social event ticket
  ].map((r, i) => ({ c2PartnerName: "", ...r, sourceRowIndex: i + 1 }));
  const { rows, errors } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027 });
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(`${rows[0].givenName} + ${rows[0].givenName2} ${rows[0].classId}`, "Jo + Kim WC2");
});
