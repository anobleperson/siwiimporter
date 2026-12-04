import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseBibList,
  planBracketBibs,
  applyBracketBibs,
  readScheduleRaces,
  DEFAULT_MISSING_BIBS,
} from "../docs/js/kayakCrossBibs.js";

const dcc = parseBibList(DEFAULT_MISSING_BIBS).bibs;

function race(raceOrder, classId, disId) {
  return { raceId: `${classId}_${disId}`, raceOrder, classId, disId };
}

function ranges(plan) {
  return plan.map((p) => `${p.classId} ${p.firstBib}-${p.lastBib}`);
}

test("parseBibList reads numbers and ranges, and reports bad tokens", () => {
  const { bibs, invalid } = parseBibList(" 126,131 , 150-153, abc, 9-3, ");
  assert.deepEqual([...bibs].sort((a, b) => a - b), [126, 131, 150, 151, 152, 153]);
  assert.deepEqual(invalid, ["abc", "9-3"]);
});

test("DCC default covers 126, 131 and 150 to 160", () => {
  assert.deepEqual([...dcc].sort((a, b) => a - b), [126, 131, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160]);
});

test("first bracket round is the earliest round each class has", () => {
  const plan = planBracketBibs(
    [race(1, "MX1", "XT"), race(2, "MX1", "X4"), race(3, "MX1", "XS"), race(4, "MX1", "XF")],
    { startBib: 100, missingBibs: new Set() }
  );
  assert.deepEqual(ranges(plan), ["MX1 100-115"]);
  assert.equal(plan[0].disId, "X4");
});

test("next class starts at the next multiple of 10, in schedule order", () => {
  const plan = planBracketBibs(
    [race(5, "MX1", "XS"), race(4, "WX1", "XS")],
    { startBib: 100, missingBibs: new Set() }
  );
  assert.deepEqual(ranges(plan), ["WX1 100-107", "MX1 110-117"]);
});

test("a range never contains a missing bib (Tas Open layout with DCC bibs)", () => {
  const plan = planBracketBibs(
    [race(7, "MX1", "X4"), race(8, "WX1U15", "XS"), race(9, "MX1U15", "XS"), race(10, "WX1", "XS")],
    { startBib: 100, missingBibs: dcc }
  );
  assert.deepEqual(ranges(plan), ["MX1 100-115", "WX1U15 140-147", "MX1U15 170-177", "WX1 180-187"]);
});

test("32-boat brackets skip past the DCC gaps", () => {
  const plan = planBracketBibs([race(3, "WX1", "X8"), race(4, "MX1", "X8")], { startBib: 100, missingBibs: dcc });
  assert.deepEqual(ranges(plan), ["WX1 170-201", "MX1 210-241"]);
});

test("a different start bib moves every range", () => {
  const plan = planBracketBibs([race(3, "WX1", "X8"), race(4, "MX1", "X8")], { startBib: 300, missingBibs: dcc });
  assert.deepEqual(ranges(plan), ["WX1 300-331", "MX1 340-371"]);
});

const TPL = [
  "<Canoe123Data>",
  "  <Schedule>",
  "    <RaceId>MX1_XT_1</RaceId>",
  "    <RaceOrder>1</RaceOrder>",
  "    <ClassId>MX1</ClassId>",
  "    <DisId>XT</DisId>",
  "    <FirstBib>1</FirstBib>",
  "  </Schedule>",
  "  <Schedule>",
  "    <RaceId>MX1_X4_1</RaceId>",
  "    <RaceOrder>2</RaceOrder>",
  "    <ClassId>MX1</ClassId>",
  "    <DisId>X4</DisId>",
  "    <StartInterval>4:00</StartInterval>",
  "  </Schedule>",
  "</Canoe123Data>",
].join("\r\n");

test("applyBracketBibs inserts FirstBib after DisId, keeping CRLF", () => {
  const { text, plan } = applyBracketBibs(TPL, { startBib: 120, missingBibs: new Set() });
  assert.deepEqual(ranges(plan), ["MX1 120-135"]);
  assert.match(text, /<DisId>X4<\/DisId>\r\n    <FirstBib>120<\/FirstBib>\r\n    <StartInterval>/);
  assert.match(text, /<FirstBib>1<\/FirstBib>/, "Time Trial FirstBib left alone");
  assert.equal(text.replace(/\r\n/g, "").includes("\n"), false);
});

test("applyBracketBibs replaces an existing FirstBib", () => {
  const once = applyBracketBibs(TPL, { startBib: 100, missingBibs: new Set() }).text;
  const twice = applyBracketBibs(once, { startBib: 200, missingBibs: new Set() }).text;
  assert.equal((twice.match(/<FirstBib>/g) || []).length, 2);
  assert.match(twice, /<FirstBib>200<\/FirstBib>/);
});

test("templates without Kayak Cross come back unchanged", () => {
  const text = readFileSync(new URL("../docs/templates/SimpleSlalomCompetition.tpl", import.meta.url), "utf8");
  const result = applyBracketBibs(text, { startBib: 100, missingBibs: dcc });
  assert.equal(result.plan.length, 0);
  assert.equal(result.text, text);
});

test("every shipped Kayak Cross template gets one FirstBib per class's first round", () => {
  for (const name of ["KayakCross3", "TasmanianOpenStateChampionships", "2027AgeNationals", "2027OpenNationals"]) {
    const text = readFileSync(new URL(`../docs/templates/${name}.tpl`, import.meta.url), "utf8");
    const { text: out, plan } = applyBracketBibs(text, { startBib: 100, missingBibs: dcc });
    assert.ok(plan.length > 0, name);
    for (const entry of plan) {
      const block = out.match(new RegExp(`<Schedule>(?:(?!</Schedule>)[\\s\\S])*<RaceId>${entry.raceId}</RaceId>[\\s\\S]*?</Schedule>`))[0];
      assert.match(block, new RegExp(`<FirstBib>${entry.firstBib}</FirstBib>`), `${name} ${entry.raceId}`);
      assert.equal((block.match(/<FirstBib>/g) || []).length, 1, `${name} ${entry.raceId}`);
    }
    assert.equal(readScheduleRaces(out).length, readScheduleRaces(text).length);
  }
});
