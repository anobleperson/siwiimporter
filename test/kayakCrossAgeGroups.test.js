// Amalgamated Kayak Cross age groups for the 2027 Age Nationals template: each
// group is its own class (Canoe123 runs one bracket per class). Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseJustGoCsv } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES, KAYAK_CROSS_AGE_GROUPS } from "../docs/js/canonicalClasses.js";
import { generateImportRows } from "../docs/js/transform.js";
import { planBracketBibs, readScheduleRaces, DEFAULT_MISSING_BIBS, DEFAULT_START_BIB, parseBibList } from "../docs/js/kayakCrossBibs.js";

const tpl = readFileSync(path.join(import.meta.dirname, "..", "docs", "templates", "2027AgeNationals.tpl"), "utf8");

function header(extra) {
  const cols = Array.from({ length: 44 }, (_, i) => `Col${i}`);
  Object.assign(cols, { 0: "FirstName", 1: "LastName", 3: "DOB", 6: "Gender", 10: "Country", 35: "Organisation" });
  return [...cols, ...extra];
}
function row(first, dob, gender) {
  const cols = Array.from({ length: 44 }, () => "");
  Object.assign(cols, { 0: first, 1: "Test", 3: dob, 6: gender, 10: "Australia", 35: "Test Club" });
  return [...cols, "Kayak Cross"];
}
const toCsv = (rows) => rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");

test("MX1/WX1 stay category-less in the canonical classes", () => {
  assert.deepEqual(CANONICAL_CLASSES.get("MX1").categories, []);
  assert.deepEqual(CANONICAL_CLASSES.get("WX1").categories, []);
});

test("age groups put each paddler in the amalgamated class for their 2027 age", () => {
  const records = parseJustGoCsv(
    toCsv([
      header(["Events Entered"]),
      row("A", "1/1/2015", "Male"), // 12
      row("B", "1/1/2005", "Male"), // 22 -> senior
      row("C", "1/1/1991", "Male"), // 36 -> senior (U23/Open/35+)
      row("D", "1/1/1980", "Male"), // 47
      row("E", "1/1/1975", "Male"), // 52 -> 45-54
      row("F", "1/1/1963", "Male"), // 64
      row("G", "1/1/1958", "Male"), // 69
      row("H", "1/1/1983", "Female"), // 44 -> 40-49
      row("I", "1/1/1978", "Female"), // 49
      row("J", "1/1/1990", "Female"), // 37 -> senior
    ])
  );
  const { rows, errors } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027, kayakCrossAgeGroups: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    rows.map((r) => [r.givenName, r.classId, r.category]),
    [
      ["A", "MX1U12", "MX1U12"],
      ["B", "MX1SEN", "MX1SEN"],
      ["C", "MX1SEN", "MX1SEN"],
      ["D", "MX1M45", "MX1M45"],
      ["E", "MX1M45", "MX1M45"],
      ["F", "MX1M55", "MX1M55"],
      ["G", "MX1M65", "MX1M65"],
      ["H", "WX1M40", "WX1M40"],
      ["I", "WX1M40", "WX1M40"],
      ["J", "WX1SEN", "WX1SEN"],
    ]
  );
});

test("without the option Kayak Cross stays in MX1/WX1", () => {
  const records = parseJustGoCsv(toCsv([header(["Events Entered"]), row("A", "1/1/2015", "Male")]));
  const { rows } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027 });
  assert.deepEqual(rows.map((r) => [r.classId, r.category]), [["MX1", ""]]);
});

test("the groups cover every age 1-100 with no gaps or overlaps", () => {
  for (const [base, groups] of KAYAK_CROSS_AGE_GROUPS) {
    assert.equal(groups[0].firstYear, 1, base);
    assert.equal(groups.at(-1).lastYear, 100, base);
    for (let i = 1; i < groups.length; i++) assert.equal(groups[i].firstYear, groups[i - 1].lastYear + 1, groups[i].classId);
  }
});

test("Age Nationals template defines each group as a class with one matching category", () => {
  const classes = new Map();
  for (const m of tpl.matchAll(/<Classes>([\s\S]*?)<\/Classes>/g)) {
    const id = m[1].match(/<ClassId>(.*?)<\/ClassId>/)[1];
    const cats = [...m[1].matchAll(/<Categories>([\s\S]*?)<\/Categories>/g)].map((c) => ({
      catId: c[1].match(/<CatId>(.*?)<\/CatId>/)[1],
      firstYear: +c[1].match(/<FirstYear>(.*?)<\/FirstYear>/)[1],
      lastYear: +c[1].match(/<LastYear>(.*?)<\/LastYear>/)[1],
    }));
    classes.set(id, cats);
  }
  assert.equal(classes.has("MX1"), false);
  assert.equal(classes.has("WX1"), false);
  for (const groups of KAYAK_CROSS_AGE_GROUPS.values()) {
    for (const g of groups) {
      assert.deepEqual(classes.get(g.classId), [{ catId: g.classId, firstYear: g.firstYear, lastYear: g.lastYear }], g.classId);
    }
  }
});

test("each scheduled group has a time trial, then semis+final (5+ boats) or a straight final (up to 4)", () => {
  const races = readScheduleRaces(tpl).filter((r) => /^[MW]X1/.test(r.classId));
  const byClass = new Map();
  for (const r of races) byClass.set(r.classId, [...(byClass.get(r.classId) ?? []), r.disId]);
  assert.equal(byClass.size, 13);
  for (const [classId, dis] of byClass) {
    assert.ok(KAYAK_CROSS_AGE_GROUPS.get(classId.slice(0, 3)).some((g) => g.classId === classId), classId);
    assert.equal(dis[0], "XT", classId);
    assert.equal(dis.at(-1), "XER", classId);
    const middle = dis.slice(1, -1).join(",");
    assert.ok(["XS,XF", "XF", ""].includes(middle), `${classId}: ${middle}`);
  }
});

test("the template's bracket FirstBibs are what the Kayak Cross bib planner would write", () => {
  const plan = planBracketBibs(readScheduleRaces(tpl), { startBib: DEFAULT_START_BIB, missingBibs: parseBibList(DEFAULT_MISSING_BIBS).bibs });
  assert.ok(plan.length >= 12);
  for (const entry of plan) {
    const block = tpl.match(new RegExp(`<Schedule>(?:(?!</Schedule>)[\\s\\S])*<RaceId>${entry.raceId}</RaceId>[\\s\\S]*?</Schedule>`))[0];
    assert.equal(block.match(/<FirstBib>(.*?)<\/FirstBib>/)[1], String(entry.firstBib), entry.raceId);
  }
});
