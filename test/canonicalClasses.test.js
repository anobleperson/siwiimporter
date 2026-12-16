import { test } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";

test("contains the 14 classes from CategoryExplorationEmpty.xml plus MC2/WC2 and Wildwater", () => {
  assert.deepEqual(
    [...CANONICAL_CLASSES.keys()],
    ["MK1", "WK1", "MC1", "WC1", "MC2", "WC2", "XC2", "MX1", "WX1", "MWC", "WWC", "MK1x3", "WK1x3", "MC1x3", "WC1x3", "XC2x3", "FR", "NA"]
  );
});

test("the four single-boat classes each have the standard 10 age categories", () => {
  for (const classId of ["MK1", "WK1", "MC1", "WC1"]) {
    const classDef = CANONICAL_CLASSES.get(classId);
    assert.equal(classDef.categories.length, 10);
    assert.deepEqual(classDef.categories[0], { catId: `${classId}U10`, firstYear: 1, lastYear: 10 });
    assert.deepEqual(classDef.categories.at(-1), { catId: `${classId}VINT`, firstYear: 55, lastYear: 100 });
  }
});

test("kayak cross, wildwater, team, forerunner, and not-assigned classes have no categories", () => {
  for (const classId of ["MX1", "MWC", "WWC", "WX1", "MK1x3", "WK1x3", "MC1x3", "WC1x3", "XC2x3", "FR", "NA"]) {
    assert.deepEqual(CANONICAL_CLASSES.get(classId).categories, []);
  }
});

test("C2 classes have the same age bands as K1 (crew age is the older paddler's)", () => {
  const bands = (classId) => CANONICAL_CLASSES.get(classId).categories.map((c) => [c.catId.slice(3), c.firstYear, c.lastYear]);
  for (const classId of ["MC2", "WC2", "XC2"]) assert.deepEqual(bands(classId), bands("MK1"), classId);
});
