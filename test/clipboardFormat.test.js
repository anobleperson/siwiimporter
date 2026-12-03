// Synthetic rows only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatClipboardRows } from "../docs/js/clipboardFormat.js";
import { buildOutputTable, OUTPUT_HEADER } from "../docs/js/transform.js";

function row(overrides) {
  return {
    familyName: "LAST",
    givenName: "First",
    familyName2: "",
    givenName2: "",
    noc: "AUS",
    birthdate: "2000-01-01",
    club: "CLB",
    classId: "WK1",
    category: "",
    bib: 1,
    ...overrides,
  };
}

const parse = (text) => text.split("\r\n").map((l) => l.split("\t"));
const BLANK_12 = Array(12).fill("");

test("2nd-name columns come after Class (Canoe123 reads cells left to right)", () => {
  const classIdx = OUTPUT_HEADER.indexOf("Class");
  assert.ok(OUTPUT_HEADER.indexOf("2nd Family Name") > classIdx);
  assert.ok(OUTPUT_HEADER.indexOf("2nd G. Name") > classIdx);
  const [header] = parse(formatClipboardRows([]));
  assert.deepEqual(header, [...OUTPUT_HEADER, "Bib\\No.", "Ranking", "Start\\Order"]);
});

test("a C2 crew carries the partner in the 2nd-name columns and is followed by a partner row", () => {
  const [, crew, partner, next] = parse(
    formatClipboardRows([row({ classId: "WC2", familyName2: "BROWN", givenName2: "Beth", bib: 7 }), row({ bib: 8 })])
  );
  assert.deepEqual(crew, ["LAST", "First", "AUS", "2000-01-01", "CLB", "WC2", "BROWN", "Beth", "", "7", "", ""]);
  assert.deepEqual(partner, ["BROWN", "Beth", ...BLANK_12.slice(2)]);
  assert.equal(next[9], "8");
});

test("a C2 crew with an unknown partner still gets a blank partner row so Canoe123 doesn't swallow the next entry", () => {
  const lines = parse(formatClipboardRows([row({ classId: "WC2", bib: 7 }), row({ familyName: "NEXT", bib: 8 })]));
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[2], BLANK_12);
  assert.equal(lines[3][0], "NEXT");
});

test("non-C2 rows get no partner row", () => {
  assert.equal(parse(formatClipboardRows([row({}), row({ classId: "MC1" })])).length, 3);
});

test("preview/CSV table has the same rows as the clipboard, minus Ranking/Start Order", () => {
  const rows = [row({ classId: "XC2", givenName2: "Kim" }), row({})];
  const table = buildOutputTable(rows, true);
  const clip = parse(formatClipboardRows(rows));
  assert.equal(table.length, clip.length);
  table.forEach((line, i) => assert.deepEqual(line.cells, clip[i].slice(0, 10)));
  assert.deepEqual(table.map((l) => l.isPartnerRow), [false, false, true, false]);
});
