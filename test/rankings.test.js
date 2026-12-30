// Synthetic data only: names are invented and the workbook is built in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { readWorkbook, parseRankings, applyRankings, nameKey } from "../docs/js/rankings.js";
import { buildOutputTable } from "../docs/js/transform.js";
import { formatClipboardRows } from "../docs/js/clipboardFormat.js";

function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const raw = Buffer.from(text);
    const deflated = i % 2 === 0; // exercise both stored and deflated entries
    const data = deflated ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflated ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(deflated ? 8 : 0, 10);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const strings = ["Rank", "Competitor", "Nation", "SMITH", "Jo", "AUS", "JONES", "Sam", "NZL", "O'BRIEN & CO", "Léa", "FRA", "Sam"];
const s = (i) => `<c r="X" t="s"><v>${i}</v></c>`;
const cell = (ref, v, str) => (str ? `<c r="${ref}" t="s"><v>${v}</v></c>` : `<c r="${ref}"><v>${v}</v></c>`);
const sheet = (rows) =>
  `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 3}">${r.join("")}</row>`).join("")}</sheetData></worksheet>`;
const mk1 = sheet([
  [cell("B3", 0, true), cell("C3", 1, true), cell("E3", 2, true)],
  [cell("B4", 1), cell("C4", 3, true), cell("D4", 4, true), cell("E4", 5, true)],
  [cell("B5", 2), cell("C5", 6, true), cell("D5", 7, true), cell("E5", 8, true)],
  [cell("B6", 3), cell("C6", 9, true), cell("D6", 10, true), cell("E6", 11, true)],
  [cell("B7", 4), cell("C7", 6, true), cell("D7", 12, true), cell("E7", 5, true)],
  [cell("B8", 5), cell("C8", 6, true), cell("D8", 12, true), cell("E8", 11, true)],
]);
const xlsx = zip({
  "xl/workbook.xml": `<workbook><sheets><sheet name="MK1" sheetId="1" r:id="rId1"/><sheet name="XC2" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst>${strings.map((t) => `<si><t>${t.replace("&", "&amp;")}</t></si>`).join("")}</sst>`,
  "xl/worksheets/sheet1.xml": mk1,
  "xl/worksheets/sheet2.xml": sheet([[cell("B3", 0, true)]]),
});

const row = (o) => ({ familyName: "X", givenName: "Y", classId: "MK1", birthdate: "", categoryAge: 30, ...o });

test("reads sheets from an xlsx (stored and deflated entries, entities, accents)", async () => {
  const sheets = await readWorkbook(xlsx);
  assert.deepEqual([...sheets.keys()], ["MK1", "XC2"]);
  assert.deepEqual(sheets.get("MK1")[3], ["", "1", "SMITH", "Jo", "AUS"]);
  assert.equal(sheets.get("MK1")[5][2], "O'BRIEN & CO");
});

test("only the single-boat sheets are ranked, with rank, name and nation", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  assert.deepEqual([...rankings.keys()], ["MK1"]);
  assert.equal(rankings.get("MK1").maxRank, 5);
  assert.equal(rankings.get("MK1").athletes[0].nation, "AUS");
});

test("nameKey ignores case, order, accents and punctuation", () => {
  assert.equal(nameKey("Léa", "O'Brien-Co"), nameKey("o brien co", "LEA"));
});

test("ranked entries keep their ICF rank; unranked follow, youngest starting first (Descending)", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  const rows = [
    row({ familyName: "Smith", givenName: "Jo" }),
    row({ familyName: "Nobody", givenName: "Old", categoryAge: 60 }),
    row({ familyName: "Nobody", givenName: "Young", categoryAge: 12 }),
    row({ familyName: "Nobody", givenName: "Mid", categoryAge: 30 }),
    row({ familyName: "Smith", givenName: "Jo", classId: "WK1" }), // no sheet for this class
  ];
  const { rows: out, report } = applyRankings(rows, rankings);
  assert.deepEqual(out.map((r) => r.ranking), ["1", "6", "8", "7", undefined]);
  assert.equal(report.ranked.length, 1);
  assert.equal(report.unranked.length, 3);
  assert.equal(rows[0].ranking, undefined, "input rows are not changed");
});

test("Ascending hands out the unranked numbers the other way round", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  const rows = [row({ categoryAge: 60 }), row({ categoryAge: 12 })];
  const { rows: out } = applyRankings(rows, rankings, { orderMode: "Ascending" });
  assert.deepEqual(out.map((r) => r.ranking), ["7", "6"]);
});

test("same age: the later birthdate is younger", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  const rows = [row({ birthdate: "2000-01-01" }), row({ birthdate: "2000-06-01" })];
  const { rows: out } = applyRankings(rows, rankings);
  assert.deepEqual(out.map((r) => r.ranking), ["6", "7"]);
});

test("a name shared by several ICF athletes: the one Australian wins, otherwise it is flagged", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  // "Sam Jones" appears for NZL (2), AUS (4) and FRA (5).
  const one = applyRankings([row({ familyName: "Jones", givenName: "Sam" })], rankings);
  assert.equal(one.rows[0].ranking, "4");
  assert.equal(one.report.ambiguous.length, 0);
});

test("the ranking shows in the clipboard (after Bib) and, when asked, in the table", () => {
  const rows = [row({ familyName: "SMITH", givenName: "Jo", ranking: "3", bib: 9, noc: "", club: "", category: "", familyName2: "", givenName2: "" })];
  const [, line] = formatClipboardRows(rows).split("\r\n");
  const cells = line.split("\t");
  assert.equal(cells[9], "9");
  assert.equal(cells[10], "3");
  assert.equal(cells[11], "");
  const [header, body] = buildOutputTable(rows, false, true);
  assert.deepEqual(header.cells.slice(-2), ["Bib\\No.", "Ranking"]);
  assert.deepEqual(body.cells.slice(-2), ["9", "3"]);
  assert.equal(buildOutputTable(rows, false)[0].cells.includes("Ranking"), false);
});

test("a shortened first name matches the one Australian with that family name, and is reported", async () => {
  const rankings = parseRankings(await readWorkbook(xlsx));
  // Ranked: "Sam JONES" AUS 4. "Samuel" is entered; "Sam" is ranked.
  const { rows: out, report } = applyRankings([row({ familyName: "Jones", givenName: "Samuel" }), row({ familyName: "Smith", givenName: "J" })], rankings);
  assert.equal(out[0].ranking, "4");
  assert.equal(report.approximate.length, 1);
  assert.equal(report.approximate[0].matchedTo, "Sam JONES");
  assert.notEqual(out[1].ranking, "1", "a one-letter given name is too short to match on");
});
