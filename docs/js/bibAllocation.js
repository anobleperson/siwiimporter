// Bib allocation for the optional "Allocate Bibs" output feature (FR19).
// Pure, DOM-free.

import { normalizeName } from "./transform.js";

/**
 * Assigns a `bib` number to every row and returns a new array reordered to
 * match: Forerunners (ClassId "FR"), then Women (ClassId starting "W"),
 * then Men (ClassId starting "M") — this is a start-list feature, so the
 * output order follows bib order rather than preserving upload order. Any
 * row with a blank ClassId (people-only mode, FR20) is grouped by its
 * `gender` letter instead. Mixed-class rows (ClassId starting "X", e.g.
 * XC2) are appended at the end with their lead paddler's bib, or the next
 * number after the men if the lead has no other entry. Any other row
 * matching none of those groups is appended at the end, unbibbed.
 *
 * Forerunners keep their given order; Women/Men are sorted youngest-first
 * (by `categoryAge`), then alphabetically by familyName/givenName. One bib
 * per unique person (by normalized name) — a person appearing on multiple
 * rows gets the same bib on all of them, and doesn't consume a second
 * number. Before Women and before Men, the bib counter rounds up to the
 * lowest multiple of 5 strictly greater than the highest bib assigned so
 * far (or starts at 1 if nothing has been assigned yet). Bib numbers in
 * `missingBibs` (bibs the club doesn't have) are never given out; the
 * counter skips past them.
 *
 * @param {import("./transform.js").OutputRow[]} rows
 * @param {{missingBibs?: Set<number>}} [options]
 * @returns {import("./transform.js").OutputRow[]}
 */
export function allocateBibs(rows, { missingBibs = new Set() } = {}) {
  const forerunnerRows = rows.filter((row) => row.classId === "FR");
  const womenRows = sortByAgeThenName(rows.filter((row) => groupLetter(row) === "W"));
  const menRows = sortByAgeThenName(rows.filter((row) => groupLetter(row) === "M"));
  const otherRows = rows.filter(
    (row) => row.classId !== "FR" && groupLetter(row) !== "W" && groupLetter(row) !== "M"
  );

  const bibByPerson = new Map();
  let nextBib = 1;
  let highestBib = 0;

  const assignGroup = (groupRows) => {
    for (const row of groupRows) {
      const key = normalizeName(row.givenName, row.familyName);
      if (!bibByPerson.has(key)) {
        while (missingBibs.has(nextBib)) nextBib += 1;
        bibByPerson.set(key, nextBib);
        highestBib = nextBib;
        nextBib += 1;
      }
      row.bib = bibByPerson.get(key);
    }
  };

  assignGroup(forerunnerRows);
  nextBib = nextGroupStart(highestBib);
  assignGroup(womenRows);
  nextBib = nextGroupStart(highestBib);
  assignGroup(menRows);

  // Mixed classes (ClassId starting "X", e.g. XC2) aren't a gender group.
  // The crew takes its lead paddler's bib from their other entries; a lead
  // with no other entry gets the next number after the men.
  const mixedRows = otherRows.filter((row) => groupLetter(row) === "X");
  for (const row of mixedRows) {
    const key = normalizeName(row.givenName, row.familyName);
    if (bibByPerson.has(key)) row.bib = bibByPerson.get(key);
  }
  assignGroup(mixedRows.filter((row) => row.bib == null));

  return [...forerunnerRows, ...womenRows, ...menRows, ...otherRows];
}

// Gender group for a row: the ClassId's first letter, or — when Class was
// left blank in people-only mode (FR20) — the row's own `gender` letter.
function groupLetter(row) {
  if (row.classId === "FR") return "FR";
  if (row.classId) return row.classId[0];
  return row.gender ?? "";
}

function nextGroupStart(highestBib) {
  if (highestBib === 0) return 1;
  return Math.floor(highestBib / 5) * 5 + 5;
}

function sortByAgeThenName(rows) {
  return [...rows].sort((a, b) => {
    const ageA = a.categoryAge ?? Infinity;
    const ageB = b.categoryAge ?? Infinity;
    if (ageA !== ageB) return ageA - ageB;
    const familyCmp = a.familyName.localeCompare(b.familyName, undefined, { sensitivity: "base" });
    if (familyCmp !== 0) return familyCmp;
    return a.givenName.localeCompare(b.givenName, undefined, { sensitivity: "base" });
  });
}
