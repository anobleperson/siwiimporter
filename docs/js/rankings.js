// ICF rankings: read the ranking workbook (.xlsx) and put a Canoe123 "Ranking"
// number on each entry. Pure, DOM-free (needs DecompressionStream, which
// browsers and Node 18+ both have), no libraries.
//
// How Canoe123 uses the number (Startlists.cs): when it builds a start list it
// sorts on Ranking. With the event's Ranking order mode on Descending (what the
// templates use) the HIGHEST number starts first, so rank 1 starts last. An
// entry with a blank Ranking gets a random place, and Canoe123 can't order
// those by age. So here every entry in a ranked class gets a number:
//   - ICF-ranked: their ICF rank, as in the workbook.
//   - Not ranked: a number after the last rank in that class's sheet, handed
//     out by age so the youngest start first.

const RANKED_SHEET = /^[MW](K1|C1)$/; // sheet name = Canoe123 class id: MK1, WK1, MC1, WC1

// ---- Reading the workbook -------------------------------------------------

/**
 * @param {ArrayBuffer | Uint8Array} buffer an .xlsx file
 * @returns {Promise<Map<string, string[][]>>} sheet name -> rows of cell text
 */
export async function readWorkbook(buffer) {
  const files = await readZip(buffer);
  const text = (name) => {
    const bytes = files.get(name);
    return bytes ? new TextDecoder().decode(bytes) : null;
  };
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("This doesn't look like an .xlsx workbook (no xl/workbook.xml).");

  const rels = new Map();
  for (const tag of tagsOf(text("xl/_rels/workbook.xml.rels") ?? "", "Relationship")) {
    const attrs = attributes(tag);
    if (attrs.Id && attrs.Target) rels.set(attrs.Id, attrs.Target);
  }
  const shared = parseSharedStrings(text("xl/sharedStrings.xml") ?? "");

  const sheets = new Map();
  for (const tag of tagsOf(workbook, "sheet")) {
    const attrs = attributes(tag);
    const target = rels.get(attrs["r:id"]);
    if (!attrs.name || !target) continue;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    const xml = text(path);
    if (xml) sheets.set(attrs.name, parseSheet(xml, shared));
  }
  return sheets;
}

function tagsOf(xml, name) {
  return xml.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];
}

function attributes(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:.-]+)="([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()];
  });
}

function textRuns(xml) {
  let out = "";
  for (const m of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) out += decodeEntities(m[1] ?? "");
  return out;
}

function parseSharedStrings(xml) {
  return (xml.match(/<si\b[\s\S]*?<\/si>|<si\b[^>]*\/>/g) ?? []).map(textRuns);
}

function columnIndex(ref) {
  let n = 0;
  for (const ch of ref.match(/^[A-Z]+/i)[0].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  for (const cell of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = attributes(`<c ${cell[1]}>`);
    if (!attrs.r) continue;
    const body = cell[2] ?? "";
    let value;
    if (attrs.t === "inlineStr") value = textRuns(body);
    else {
      const v = body.match(/<v>([\s\S]*?)<\/v>/);
      if (!v) continue;
      value = attrs.t === "s" ? (shared[Number(v[1])] ?? "") : decodeEntities(v[1]);
    }
    const rowIndex = Number(attrs.r.match(/\d+/)[0]) - 1;
    (rows[rowIndex] ??= [])[columnIndex(attrs.r)] = value;
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (v) => v ?? ""));
}

// A zip reader that is just enough for .xlsx: stored or deflated entries,
// found through the central directory.
async function readZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("This isn't an .xlsx file (not a zip archive). Save the rankings as .xlsx.");

  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error("The .xlsx file is damaged (bad zip directory).");
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    pos += 46 + nameLength + extraLength + commentLength;

    if (!name.startsWith("xl/") || !name.endsWith(".xml") && !name.endsWith(".rels")) continue;
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflate(data));
    else throw new Error(`The .xlsx file uses an unsupported compression method (${method}).`);
  }
  return files;
}

async function inflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ---- Reading the rankings -------------------------------------------------

/**
 * @typedef {Object} RankedAthlete
 * @property {number} rank
 * @property {string} family
 * @property {string} given
 * @property {string} nation
 *
 * @typedef {Object} ClassRankings
 * @property {RankedAthlete[]} athletes
 * @property {number} maxRank  the last rank in the sheet
 * @property {Map<string, RankedAthlete[]>} byName  name key -> athletes
 */

/**
 * Pulls the single-boat classes (MK1, WK1, MC1, WC1) out of the workbook.
 * Each sheet has a header row with "Rank", "Competitor" (family name, then
 * the given name in the next column) and "Nation".
 *
 * @param {Map<string, string[][]>} sheets from readWorkbook
 * @returns {Map<string, ClassRankings>} class id -> rankings
 */
export function parseRankings(sheets) {
  const result = new Map();
  for (const [name, rows] of sheets) {
    if (!RANKED_SHEET.test(name)) continue;
    const headerAt = rows.findIndex((row) => row?.some((cell) => String(cell).trim() === "Rank"));
    if (headerAt < 0) continue;
    const header = rows[headerAt];
    const rankCol = header.findIndex((c) => String(c).trim() === "Rank");
    const familyCol = header.findIndex((c) => String(c).trim() === "Competitor");
    const nationCol = header.findIndex((c) => String(c).trim() === "Nation");
    if (familyCol < 0) continue;

    const athletes = [];
    for (const row of rows.slice(headerAt + 1)) {
      if (!row) continue;
      const rank = Number(String(row[rankCol] ?? "").replace(",", "."));
      const family = String(row[familyCol] ?? "").trim();
      if (!Number.isInteger(rank) || rank < 1 || !family) continue;
      athletes.push({
        rank,
        family,
        given: String(row[familyCol + 1] ?? "").trim(),
        nation: String(row[nationCol] ?? "").trim().toUpperCase(),
      });
    }
    if (athletes.length === 0) continue;

    const byName = new Map();
    for (const athlete of athletes) {
      const key = nameKey(athlete.given, athlete.family);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(athlete);
    }
    result.set(name, { athletes, maxRank: Math.max(...athletes.map((a) => a.rank)), byName });
  }
  return result;
}

/**
 * Order- and accent-insensitive: "Jo SMITH", "smith, jo" and
 * "Jo Smith" are the same person, and so are names whose family-name
 * words were split differently between the two files ("VAN DER BERG" / "Jan").
 */
export function nameKey(given, family) {
  return `${given} ${family}`
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");
}

// ---- Giving entries a Ranking ---------------------------------------------

/**
 * Sets `ranking` (a string, ready for Canoe123's Ranking column) on every row
 * in a ranked class (MK1, WK1, MC1, WC1). Returns new rows; others untouched.
 *
 * @param {import("./transform.js").OutputRow[]} rows
 * @param {Map<string, ClassRankings>} rankings from parseRankings
 * @param {{orderMode?: "Descending"|"Ascending"}} [options] the event's Ranking
 *   order mode in Canoe123 (Descending starts the highest number first)
 * @returns {{rows: import("./transform.js").OutputRow[], report: RankingReport}}
 */
export function applyRankings(rows, rankings, { orderMode = "Descending" } = {}) {
  const report = { ranked: [], unranked: [], ambiguous: [], approximate: [] };
  const out = rows.map((row) => ({ ...row }));
  const unrankedByClass = new Map();

  for (const row of out) {
    const classRankings = rankings.get(row.classId);
    if (!classRankings) continue;
    const label = `${row.givenName} ${row.familyName}`.trim();
    const candidates = classRankings.byName.get(nameKey(row.givenName, row.familyName)) ?? [];
    let match = candidates.length === 1 ? candidates[0] : null;
    if (candidates.length > 1) {
      // Same name more than once in the sheet (different nations): take the
      // Australian, if there is exactly one.
      const australian = candidates.filter((a) => a.nation === "AUS");
      if (australian.length === 1) match = australian[0];
      else {
        report.ambiguous.push({ classId: row.classId, person: label, candidates });
      }
    }
    if (!match && candidates.length === 0) {
      match = matchShortenedName(row, classRankings);
      if (match) {
        report.approximate.push({
          classId: row.classId,
          person: label,
          matchedTo: `${match.given} ${match.family}`,
          rank: match.rank,
        });
      }
    }
    if (match) {
      row.ranking = String(match.rank);
      report.ranked.push({ classId: row.classId, person: label, rank: match.rank });
    } else {
      if (!unrankedByClass.has(row.classId)) unrankedByClass.set(row.classId, []);
      unrankedByClass.get(row.classId).push(row);
    }
  }

  for (const [classId, group] of unrankedByClass) {
    const base = rankings.get(classId).maxRank;
    // Youngest first. Canoe123 starts the highest number first when
    // Descending, the lowest first when Ascending.
    const youngestFirst = [...group].sort(compareYoungestFirst);
    youngestFirst.forEach((row, i) => {
      const n = orderMode === "Ascending" ? i + 1 : youngestFirst.length - i;
      row.ranking = String(base + n);
      report.unranked.push({ classId, person: `${row.givenName} ${row.familyName}`.trim(), ranking: base + n });
    });
  }
  return { rows: out, report };
}

// "Alex" entered, "Alexander" ranked (or the reverse): same family name, one
// given name starting with the other (at least 3 letters), exactly one
// Australian athlete. Reported so it can be checked.
function matchShortenedName(row, classRankings) {
  const family = nameKey("", row.familyName);
  const given = nameKey(row.givenName, "").split(" ")[0] ?? "";
  if (given.length < 3) return null;
  const found = classRankings.athletes.filter((a) => {
    if (a.nation !== "AUS" || nameKey("", a.family) !== family) return false;
    const other = nameKey(a.given, "").split(" ")[0] ?? "";
    return other.length >= 3 && (other.startsWith(given) || given.startsWith(other));
  });
  return found.length === 1 ? found[0] : null;
}

/**
 * @typedef {Object} RankingReport
 * @property {{classId: string, person: string, rank: number}[]} ranked
 * @property {{classId: string, person: string, ranking: number}[]} unranked
 * @property {{classId: string, person: string, candidates: RankedAthlete[]}[]} ambiguous
 * @property {{classId: string, person: string, matchedTo: string, rank: number}[]} approximate
 *   matched on a shortened given name (Alex/Alexander); worth a look
 */

function compareYoungestFirst(a, b) {
  const ageA = a.categoryAge ?? Infinity;
  const ageB = b.categoryAge ?? Infinity;
  if (ageA !== ageB) return ageA - ageB;
  // Same age: the later birthdate is younger (ISO dates compare as text).
  if (a.birthdate !== b.birthdate) {
    if (!a.birthdate) return 1;
    if (!b.birthdate) return -1;
    return a.birthdate < b.birthdate ? 1 : -1;
  }
  return (
    a.familyName.localeCompare(b.familyName, undefined, { sensitivity: "base" }) ||
    a.givenName.localeCompare(b.givenName, undefined, { sensitivity: "base" })
  );
}
