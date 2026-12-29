import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_OPTIONS, OPTION_LABELS, PRESETS, DEFAULT_PRESET_ID, getPreset, differingOptions, describeOptions } from "../docs/js/presets.js";
import { TEMPLATES } from "../docs/js/templates.js";

test("preset ids are unique and the default preset exists", () => {
  const ids = PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(DEFAULT_PRESET_ID));
});

test("every preset names a real template and sets exactly the known options", () => {
  const files = new Set(TEMPLATES.map((t) => t.file));
  for (const preset of PRESETS) {
    if (preset.template !== null) assert.ok(files.has(preset.template), `${preset.id}: ${preset.template}`);
    assert.deepEqual(Object.keys(preset.options).sort(), Object.keys(BASE_OPTIONS).sort(), preset.id);
    assert.ok(preset.name && preset.description, preset.id);
  }
  assert.deepEqual(Object.keys(OPTION_LABELS).sort(), Object.keys(BASE_OPTIONS).sort());
});

test("no preset turns on both Kayak Cross groupings (the U15/Open split would win)", () => {
  for (const preset of PRESETS) {
    assert.ok(!(preset.options.splitKayakCross && preset.options.kayakCrossAgeGroups), preset.id);
  }
});

test("the Age Nationals preset matches the importer options it needs", () => {
  const { options, template, year } = getPreset("age-nationals-2027");
  assert.equal(template, "templates/2027AgeNationals.tpl");
  assert.equal(year, 2027);
  assert.equal(options.schoolInCountry, true);
  assert.equal(options.kayakCrossAgeGroups, true);
  assert.equal(options.splitKayakCross, false);
  assert.equal(options.allocateBibs, false);
  assert.equal(getPreset("tas-open").options.splitKayakCross, true);
});

test("an unknown or missing id falls back to the default preset", () => {
  assert.equal(getPreset("nope").id, DEFAULT_PRESET_ID);
  assert.equal(getPreset(null).id, DEFAULT_PRESET_ID);
});

test("differingOptions and describeOptions", () => {
  const age = getPreset("age-nationals-2027").options;
  assert.deepEqual(differingOptions(age, age), []);
  assert.deepEqual(differingOptions(age, { ...age, allocateBibs: true, schoolInCountry: false }).sort(), ["allocateBibs", "schoolInCountry"]);
  assert.equal(describeOptions(BASE_OPTIONS), "normalized names, forerunners, bibs");
  assert.equal(describeOptions({ ...BASE_OPTIONS, normalizeNames: false, forerunner: false, allocateBibs: false }), "none");
});
