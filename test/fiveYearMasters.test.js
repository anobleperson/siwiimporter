// 5-year masters age groups for the 2027 Age Nationals template. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FIVE_YEAR_MASTERS_CLASSES, fiveYearMastersCatId } from "../docs/js/canonicalClasses.js";

const tpl = readFileSync(path.join(import.meta.dirname, "..", "docs", "templates", "2027AgeNationals.tpl"), "utf8");

test("ages map to 5-year blocks, with 80+ open-ended", () => {
  const cases = [[34, null], [35, "MK1M35"], [39, "MK1M35"], [40, "MK1M40"], [54, "MK1M50"], [55, "MK1M55"], [64, "MK1M60"], [65, "MK1M65"], [79, "MK1M75"], [80, "MK1M80"], [95, "MK1M80"]];
  for (const [age, expected] of cases) assert.equal(fiveYearMastersCatId("MK1", age), expected, String(age));
});

test("only slalom single-boat and C2 classes are affected", () => {
  assert.equal(fiveYearMastersCatId("MX1", 50), null);
  assert.equal(fiveYearMastersCatId("MK1x3", 50), null);
  assert.equal(fiveYearMastersCatId("MK1", null), null);
});

test("every id the importer can produce exists in the template with matching ages", () => {
  for (const classId of FIVE_YEAR_MASTERS_CLASSES) {
    for (let age = 35; age <= 100; age++) {
      const catId = fiveYearMastersCatId(classId, age);
      const m = new RegExp(`<CatId>${catId}</CatId>\\s*<ClassId>${classId}</ClassId>\\s*<Category>[^<]*</Category>\\s*<FirstYear>(\\d+)</FirstYear>\\s*<LastYear>(\\d+)</LastYear>`).exec(tpl);
      assert.ok(m, `${catId} missing from template`);
      assert.ok(age >= Number(m[1]) && age <= Number(m[2]), `${catId} range ${m[1]}-${m[2]} excludes ${age}`);
    }
  }
});

test("template no longer has Masters/Veteran/Vintage wording or ids", () => {
  assert.doesNotMatch(tpl, /MASTERS|VETERAN|VINTAGE|<CatId>\w*(MAS|VET|VINT)<\/CatId>/);
});

import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generateImportRows } from "../docs/js/transform.js";

test("importer assigns the 5-year category only when the option is on", () => {
  const rec = { firstName: "Al", lastName: "Test", dob: "1/1/1968", gender: "Male", country: "Australia", organisation: "Test Club", classTokens: ["K1"], c2PartnerName: "", sourceRowIndex: 1 };
  const cfg = { classes: CANONICAL_CLASSES, competitionYear: 2027 };
  const on = generateImportRows([rec], { ...cfg, fiveYearMasters: true }).rows[0];
  const off = generateImportRows([rec], cfg).rows[0];
  assert.equal(on.category, "MK1M55"); // age 59
  assert.equal(off.category, "MK1VINT");
});
