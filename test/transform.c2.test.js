// Hand-crafted C2 fixtures — the real example files contain no C2 usage,
// so this exercises the pairing logic against constructed records.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateImportRows, moveC2RowsToEnd } from "../docs/js/transform.js";

function record(overrides) {
  return {
    firstName: "First",
    lastName: "Last",
    dob: "1/1/2000",
    gender: "Male",
    country: "Australia",
    organisation: "Some Club",
    classTokens: [],
    c2PartnerName: "",
    sourceRowIndex: 1,
    ...overrides,
  };
}

function siwiConfigWithC2() {
  return {
    classes: new Map([
      ["MC2", { classId: "MC2", categories: [{ catId: "MC2OPN", firstYear: 15, lastYear: 99 }] }],
      ["WC2", { classId: "WC2", categories: [{ catId: "WC2OPN", firstYear: 15, lastYear: 99 }] }],
      ["XC2", { classId: "XC2", categories: [] }],
    ]),
    competitionYear: 2025,
  };
}

test("valid C2 pair produces a single combined row, older paddler sets category", () => {
  const alice = record({
    firstName: "Alice",
    lastName: "Anderson",
    dob: "1/1/1990", // older -> age 35
    gender: "Female",
    classTokens: ["C2"],
    c2PartnerName: "Beth Brown",
    sourceRowIndex: 1,
  });
  const beth = record({
    firstName: "Beth",
    lastName: "Brown",
    dob: "1/1/2005", // younger -> age 20
    gender: "Female",
    classTokens: ["C2"],
    c2PartnerName: "Alice Anderson",
    sourceRowIndex: 2,
  });

  const { rows, errors } = generateImportRows([alice, beth], siwiConfigWithC2());

  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classId, "WC2");
  assert.equal(rows[0].familyName, "Anderson");
  assert.equal(rows[0].familyName2, "Brown");
  // Older paddler (Alice, age 35 in 2025) determines category; if the
  // younger paddler's age (20) had been used it would still fall in the
  // same OPN bucket here, so also assert the birthdate came from the
  // initiator to confirm which record drove the row.
  assert.equal(rows[0].birthdate, "1990-01-01");
});

test("partner's other solo class still emitted; pair not duplicated", () => {
  const alice = record({
    firstName: "Alice",
    lastName: "Anderson",
    dob: "1/1/1990",
    gender: "Female",
    classTokens: ["C2"],
    c2PartnerName: "Beth Brown",
    sourceRowIndex: 1,
  });
  const beth = record({
    firstName: "Beth",
    lastName: "Brown",
    dob: "1/1/2005",
    gender: "Female",
    classTokens: ["K1", "C2"],
    c2PartnerName: "Alice Anderson",
    sourceRowIndex: 2,
  });
  const siwiConfig = siwiConfigWithC2();
  siwiConfig.classes.set("WK1", {
    classId: "WK1",
    categories: [{ catId: "WK1U23", firstYear: 15, lastYear: 23 }],
  });

  const { rows, errors } = generateImportRows([alice, beth], siwiConfig);

  assert.deepEqual(errors, []);
  const c2Rows = rows.filter((r) => r.classId === "WC2");
  const k1Rows = rows.filter((r) => r.classId === "WK1");
  assert.equal(c2Rows.length, 1, "exactly one combined C2 row, not two");
  assert.equal(k1Rows.length, 1, "Beth's own solo K1 class still processed");
  assert.equal(k1Rows[0].familyName, "Brown");
});

test("blank partner name is an error, but the paddler is still imported without a partner", () => {
  const alice = record({ classTokens: ["C2"], c2PartnerName: "" });
  const { rows, errors } = generateImportRows([alice], siwiConfigWithC2());
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].classId, rows[0].givenName2, rows[0].familyName2], ["MC2", "", ""]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /no partner name.*imported without a partner/);
});

test("partner not found is an error, but the crew is imported with the name as typed", () => {
  const alice = record({ classTokens: ["C2"], c2PartnerName: "Nobody Here" });
  const { rows, errors } = generateImportRows([alice], siwiConfigWithC2());
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].classId, rows[0].givenName2, rows[0].familyName2], ["MC2", "Nobody", "Here"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /not found.*partner name as given.*same-gender/);
});

test("a partner typed as a first name only goes in the 2nd given name", () => {
  const alice = record({ classTokens: ["C2"], c2PartnerName: "Kim" });
  const { rows } = generateImportRows([alice], siwiConfigWithC2());
  assert.deepEqual([rows[0].givenName2, rows[0].familyName2], ["Kim", ""]);
});

test("ambiguous partner match (duplicate name in roster) is an error; crew imported with the name as typed", () => {
  const alice = record({
    firstName: "Alice",
    lastName: "Anderson",
    classTokens: ["C2"],
    c2PartnerName: "Beth Brown",
    sourceRowIndex: 1,
  });
  const beth1 = record({ firstName: "Beth", lastName: "Brown", sourceRowIndex: 2 });
  const beth2 = record({ firstName: "Beth", lastName: "Brown", sourceRowIndex: 3 });

  const { rows, errors } = generateImportRows([alice, beth1, beth2], siwiConfigWithC2());
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].givenName2, rows[0].familyName2], ["Beth", "Brown"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /multiple entries/);
});

test("a mixed-gender crew is paired into XC2 with no category", () => {
  const alice = record({
    firstName: "Alice",
    lastName: "Anderson",
    gender: "Female",
    classTokens: ["C2"],
    c2PartnerName: "Bob Brown",
    sourceRowIndex: 1,
  });
  const bob = record({
    firstName: "Bob",
    lastName: "Brown",
    gender: "Male",
    classTokens: ["C2"],
    c2PartnerName: "Alice Anderson",
    sourceRowIndex: 2,
  });

  const { rows, errors, warnings } = generateImportRows([alice, bob], siwiConfigWithC2());
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classId, "XC2");
  assert.equal(rows[0].category, "");
  assert.equal(rows[0].givenName2, "Bob");
});

test("partner who named someone else is still paired, with a warning", () => {
  const hal = record({ firstName: "Hal", lastName: "Hill", classTokens: ["C2"], c2PartnerName: "Ari Hill", sourceRowIndex: 1 });
  const ari = record({ firstName: "Ari", lastName: "Hill", classTokens: ["C2"], c2PartnerName: "Jo Jones", sourceRowIndex: 2 });

  const { rows, errors, warnings } = generateImportRows([hal, ari], siwiConfigWithC2());
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classId, "MC2");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].person, "Ari Hill");
  assert.match(warnings[0].message, /named "Jo Jones"/);
});

test("missing crew ClassId in the project is an error; crew imported with Class blank", () => {
  const alice = record({
    firstName: "Alice",
    lastName: "Anderson",
    classTokens: ["C2"],
    c2PartnerName: "Beth Brown",
    sourceRowIndex: 1,
  });
  const beth = record({
    firstName: "Beth",
    lastName: "Brown",
    classTokens: ["C2"],
    c2PartnerName: "Alice Anderson",
    sourceRowIndex: 2,
  });
  const siwiConfig = { classes: new Map(), competitionYear: 2025 }; // no MC2 defined

  const { rows, errors } = generateImportRows([alice, beth], siwiConfig);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classId, "");
  assert.equal(rows[0].givenName2, "Beth");
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /not a recognized class/);
});

test("crew forms when only one paddler named the other, by first name; one row, from the earlier paddler", () => {
  // The paddler who left the partner blank comes first in the file — the
  // case that used to produce two half-crews.
  const kim = record({ firstName: "Kim", lastName: "Kerr", gender: "Female", dob: "14/3/2000", classTokens: ["C2"], sourceRowIndex: 1 });
  const lou = record({ firstName: "Lou", lastName: "Lane", gender: "Female", dob: "29/10/2000", classTokens: ["C2"], c2PartnerName: "Kim", sourceRowIndex: 2 });

  const { rows, errors, warnings } = generateImportRows([kim, lou], siwiConfigWithC2());
  assert.deepEqual(errors.map((e) => e.message), []);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0].familyName, rows[0].givenName, rows[0].familyName2, rows[0].givenName2, rows[0].classId],
    ["Kerr", "Kim", "Lane", "Lou", "WC2"]
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].person, "Lou Lane");
  assert.match(warnings[0].message, /matched to "Kim Kerr" by first name only/);
});

test("first-name-only partner shared by two entrants is ambiguous", () => {
  const alice = record({ firstName: "Alice", lastName: "Anderson", classTokens: ["C2"], c2PartnerName: "Kim", sourceRowIndex: 1 });
  const kim1 = record({ firstName: "Kim", lastName: "Kerr", sourceRowIndex: 2 });
  const kim2 = record({ firstName: "Kim", lastName: "Smith", sourceRowIndex: 3 });

  const { rows, errors } = generateImportRows([alice, kim1, kim2], siwiConfigWithC2());
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].givenName2, rows[0].familyName2], ["Kim", ""]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /multiple entries/);
});

test("mutual pairs are settled before one-sided claims", () => {
  // Cy names Beth, but Beth and Alice named each other: Alice+Beth crew,
  // Cy left unpaired.
  const cy = record({ firstName: "Cy", lastName: "Cole", gender: "Female", classTokens: ["C2"], c2PartnerName: "Beth Brown", sourceRowIndex: 1 });
  const alice = record({ firstName: "Alice", lastName: "Anderson", gender: "Female", classTokens: ["C2"], c2PartnerName: "Beth Brown", sourceRowIndex: 2 });
  const beth = record({ firstName: "Beth", lastName: "Brown", gender: "Female", classTokens: ["C2"], c2PartnerName: "Alice Anderson", sourceRowIndex: 3 });

  const { rows, errors } = generateImportRows([cy, alice, beth], siwiConfigWithC2());
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].givenName, rows[0].givenName2], ["Cy", "Beth"]);
  assert.deepEqual([rows[1].givenName, rows[1].givenName2], ["Alice", "Beth"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /already paired with someone else/);
});

test("partner who didn't enter C2 themselves is still paired, even when earlier in the file", () => {
  const beth = record({ firstName: "Beth", lastName: "Brown", gender: "Female", classTokens: ["K1"], sourceRowIndex: 1 });
  const alice = record({ firstName: "Alice", lastName: "Anderson", gender: "Female", classTokens: ["C2"], c2PartnerName: "Beth Brown", sourceRowIndex: 2 });
  const config = siwiConfigWithC2();
  config.classes.set("WK1", { classId: "WK1", categories: [] });

  const { rows } = generateImportRows([beth, alice], config);
  const crew = rows.filter((r) => r.classId === "WC2");
  assert.equal(crew.length, 1);
  assert.deepEqual([crew[0].givenName, crew[0].givenName2], ["Alice", "Beth"]);
});

test("moveC2RowsToEnd puts C2 crews last, keeping relative order", () => {
  const rows = [
    { familyName: "A", classId: "MC2" },
    { familyName: "B", classId: "MK1" },
    { familyName: "C", classId: "XC2" },
    { familyName: "D", classId: "WC1" },
    { familyName: "E", classId: "WC2" },
  ];
  assert.deepEqual(moveC2RowsToEnd(rows).map((r) => r.familyName), ["B", "D", "A", "C", "E"]);
});

test("a paddler who ticks two C2 classes still gets one crew row (Canoe123 rejects duplicates)", () => {
  const alice = record({ firstName: "Alice", lastName: "Anderson", gender: "Female", classTokens: ["Women's C2", "Mixed C2"], c2PartnerName: "Bob Brown" });
  const bob = record({ firstName: "Bob", lastName: "Brown", classTokens: ["Mixed C2"], c2PartnerName: "Alice Anderson" });
  const { rows } = generateImportRows([alice, bob], siwiConfigWithC2());
  assert.equal(rows.filter((r) => r.classId === "XC2").length, 1);
  assert.equal(rows.length, 1);
});
