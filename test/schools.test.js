import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSchoolCode } from "../docs/js/schools.js";
import { parseJustGoCsv } from "../docs/js/justgo.js";
import { generatePeopleOnlyRows } from "../docs/js/transform.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";

test("resolveSchoolCode matches codes and names, ignoring case and punctuation", () => {
  for (const answer of ["TFS", "tfs", "The Friends School", "Friends School"]) {
    assert.deepEqual(resolveSchoolCode(answer), { code: "TFS", status: "matched" }, answer);
  }
  assert.equal(resolveSchoolCode("South Hobart ").code, "SHPS");
  assert.equal(resolveSchoolCode("St. Mary's College").code, "SMC");
  assert.equal(resolveSchoolCode("Homeschool").code, "HSS");
  assert.equal(resolveSchoolCode("St Columbas Catholic College Springwood").code, "CCC");
});

test("resolveSchoolCode tells blank answers from unlisted schools", () => {
  for (const answer of ["", undefined, "N/A", "Not applicable"]) {
    assert.equal(resolveSchoolCode(answer).status, "none", String(answer));
  }
  assert.equal(resolveSchoolCode("Imaginary High School").status, "unknown");
  // Only a whole-answer match counts.
  assert.equal(resolveSchoolCode("Hobart").status, "unknown");
});

test("a listed school replaces the club; an unlisted one keeps it and warns", () => {
  const header = Array.from({ length: 40 }, (_, i) => `Column ${i}`);
  Object.assign(header, {
    0: "FirstName",
    1: "LastName",
    3: "DOB",
    6: "Gender",
    10: "Country",
    15: "TicketName",
    35: "Organisation",
    38: "Entry - NGB:Paddlers School they are representing - if applicable:",
  });
  const row = (first, school) => {
    const cells = Array(40).fill("");
    Object.assign(cells, { 0: first, 1: "SMITH", 3: "1/1/2012", 6: "Female", 35: "Derwent Canoe Club (CL000229)", 38: school });
    return cells;
  };
  const csv = [header, row("Jo", "Taroona High School"), row("Sam", "Imaginary High School"), row("Kim", "")]
    .map((cells) => cells.map((c) => `"${c}"`).join(","))
    .join("\n");

  const { rows, warnings } = generatePeopleOnlyRows(parseJustGoCsv(csv), {
    classes: CANONICAL_CLASSES,
    competitionYear: 2027,
    boatType: "K1",
  });

  assert.deepEqual(rows.map((r) => r.club), ["THS", "DCC", "DCC"]);
  const clubWarnings = warnings.filter((w) => w.field === "Club");
  assert.equal(clubWarnings.length, 1);
  assert.match(clubWarnings[0].message, /"Imaginary High School"\) has no school code/);
});

test("with schoolInCountry, the school goes in Ctry. and the club stays in Club", () => {
  const header = Array.from({ length: 40 }, (_, i) => `Column ${i}`);
  Object.assign(header, {
    0: "FirstName",
    1: "LastName",
    3: "DOB",
    6: "Gender",
    10: "Country",
    15: "TicketName",
    35: "Organisation",
    38: "Entry - NGB:Paddlers School they are representing - if applicable:",
  });
  const row = (first, school) => {
    const cells = Array(40).fill("");
    Object.assign(cells, { 0: first, 1: "SMITH", 3: "1/1/2012", 6: "Female", 10: "Australia", 35: "Derwent Canoe Club (CL000229)", 38: school });
    return cells;
  };
  const csv = [header, row("Jo", "Taroona High School"), row("Sam", "Imaginary High School"), row("Kim", "")]
    .map((cells) => cells.map((c) => `"${c}"`).join(","))
    .join("\n");

  const { rows, warnings } = generatePeopleOnlyRows(parseJustGoCsv(csv), {
    classes: CANONICAL_CLASSES,
    competitionYear: 2027,
    boatType: "K1",
    schoolInCountry: true,
  });

  assert.deepEqual(rows.map((r) => r.noc), ["THS", "", ""]);
  assert.deepEqual(rows.map((r) => r.club), ["DCC", "DCC", "DCC"]);
  const schoolWarnings = warnings.filter((w) => w.derivedValue === "Imaginary High School");
  assert.equal(schoolWarnings.length, 1);
  assert.equal(schoolWarnings[0].field, "Ctry.");
  assert.match(schoolWarnings[0].message, /Ctry\. is left blank/);
});
