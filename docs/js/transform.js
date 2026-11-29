// Core cross-reference pipeline: JustGo records + class/category config ->
// Canoe123 import rows. Pure, DOM-free.
//
// Design: never early-return on a per-row/per-token problem. Every issue is
// collected into `errors` (blocking) or `warnings` (non-blocking) so the
// caller can show the user everything wrong in one pass, per the confirmed
// "raise an error, don't create the file, explain what field and the
// issue was" requirement.

import { parseAustralianDate, resolveClubField, extractClubIds } from "./justgo.js";
import { buildScopedAbbreviations } from "./clubs.js";
import { findCategory } from "./categories.js";
import { KAYAK_CROSS_SPLIT, KAYAK_CROSS_U15_MAX_AGE } from "./canonicalClasses.js";
import { countryNameToNoc } from "./noc.js";

export const OUTPUT_HEADER = [
  "Family Name",
  "G.Name",
  "2nd Family Name",
  "2nd G. Name",
  "Ctry",
  "Birthdate",
  "Club",
  "Class",
  "Category",
];

/**
 * @typedef {Object} Issue
 * @property {"error"|"warning"} severity
 * @property {number} sourceRowIndex
 * @property {string} person
 * @property {string} field
 * @property {string} [derivedValue]
 * @property {string} message
 *
 * @typedef {Object} OutputRow
 * @property {string} familyName
 * @property {string} givenName
 * @property {string} familyName2
 * @property {string} givenName2
 * @property {string} noc
 * @property {string} birthdate
 * @property {string} club
 * @property {string} classId
 * @property {string} category
 * @property {number|null} categoryAge - age used for the category calculation
 *   (or would have been, for a no-category class); null only if no race year
 *   was available. Used by bibAllocation.js to sort youngest-first.
 * @property {"M"|"W"|""} [gender] - set by people-only mode (FR20) so bib
 *   allocation can still group by gender when Class is blank.
 */

/**
 * @param {import("./justgo.js").JustGoRecord[]} records
 * @param {{classes: Map<string, import("./categories.js").ClassDef>, competitionYear: number, splitKayakCrossU15?: boolean}} classesConfig
 * @returns {{rows: OutputRow[], errors: Issue[], warnings: Issue[]}}
 */
export function generateImportRows(records, classesConfig) {
  const rows = [];
  const errors = [];
  const warnings = [];
  const nameIndex = buildNameIndex(records);
  const consumedC2 = new Set();

  // Disambiguation (FR10) is scoped to this event's actual participants —
  // records with no class tokens never produce a Club output cell, so their
  // club memberships mustn't influence whether another club's abbreviation
  // gets a "-<club number>" suffix.
  const competingClubIds = records
    .filter((record) => record.classTokens.length > 0)
    .flatMap((record) => extractClubIds(record.organisation));
  const clubAbbreviations = buildScopedAbbreviations(competingClubIds);

  const ctx = { classesConfig, rows, errors, warnings, clubAbbreviations };

  for (const record of records) {
    if (record.classTokens.length === 0) continue; // not competing, silent skip

    for (const token of record.classTokens) {
      const normalized = canonicalizeEventToken(normalizeClassToken(token));
      if (isTeamEventToken(normalized)) {
        warnTeamEventSkipped(record, token, ctx);
      } else if (normalized === "C2") {
        processC2(record, nameIndex, consumedC2, ctx);
      } else {
        processSolo(record, normalized, ctx);
      }
    }
  }

  return { rows, errors, warnings };
}

/** Boat types offered in people-only mode (FR20); "" means leave Class blank. */
export const PEOPLE_ONLY_BOAT_TYPES = ["K1", "C1", "X1"];

/**
 * People-only mode (FR20): every record becomes exactly one entrant row,
 * regardless of any class column. The Class is the chosen boat type with a
 * M/W prefix from Gender (e.g. X1 -> MX1/WX1), or blank when `boatType` is
 * "". Category is computed as usual when the class has age bands. C2
 * pairing doesn't apply. Callers filter records by ticket beforehand (FR21).
 *
 * @param {import("./justgo.js").JustGoRecord[]} records
 * @param {{classes: Map<string, import("./categories.js").ClassDef>, competitionYear: number, boatType: string, splitKayakCrossU15?: boolean}} config
 * @returns {{rows: OutputRow[], errors: Issue[], warnings: Issue[]}}
 */
export function generatePeopleOnlyRows(records, config) {
  const rows = [];
  const errors = [];
  const warnings = [];
  const clubAbbreviations = buildScopedAbbreviations(
    records.flatMap((record) => extractClubIds(record.organisation))
  );
  const ctx = { classesConfig: config, rows, errors, warnings, clubAbbreviations };
  const boatType = normalizeClassToken(config.boatType ?? "");

  for (const record of records) {
    if (!record.firstName && !record.lastName) continue; // nobody to import

    const letter = genderLetter(record.gender);
    let classId = "";
    if (boatType) {
      if (letter) {
        classId = letter + boatType;
      } else {
        warnings.push(
          issue(
            record,
            "Gender",
            record.gender,
            `Unrecognized gender "${record.gender}" (expected Male/Female); Class left blank.`,
            "warning"
          )
        );
      }
    }

    const classDef = classId ? config.classes.get(classId) : null;
    if (classId && !classDef) {
      errors.push(issue(record, "Class", classId, `Class "${classId}" is not a recognized class.`));
      continue;
    }
    const needsCategory = Boolean(classDef && classDef.categories.length > 0);

    const dob = parseAustralianDate(record.dob);
    if (!dob) {
      if (needsCategory) {
        errors.push(issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}".`));
        continue;
      }
      warnings.push(
        issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}"; Birthdate left blank.`, "warning")
      );
    }

    const age = dob && config.competitionYear != null ? config.competitionYear - dob.year : null;

    let category = null;
    if (needsCategory) {
      if (age == null) {
        errors.push(issue(record, "Race year", undefined, "No race year was selected."));
        continue;
      }
      category = findCategory(classDef, age);
      if (!category) {
        errors.push(issue(record, "Category", String(age), `No category in class "${classId}" covers age ${age}.`));
        continue;
      }
    }

    if (config.splitKayakCrossU15 && KAYAK_CROSS_SPLIT.has(classId)) {
      const split = splitKayakCross(record, classId, age, errors);
      if (!split) continue;
      classId = split.classId;
      category = { catId: split.catId };
    }

    const noc = countryNameToNoc(record.country);
    if (record.country && !noc) {
      warnings.push(
        issue(record, "Country", record.country, `Country "${record.country}" has no known NOC code; Ctry left blank.`, "warning")
      );
    }

    rows.push({
      familyName: record.lastName,
      givenName: record.firstName,
      familyName2: "",
      givenName2: "",
      noc: noc ?? "",
      birthdate: dob ? formatIsoDate(dob) : "",
      club: resolveClub(record, ctx),
      classId,
      category: category ? category.catId : "",
      categoryAge: age,
      // Lets bibAllocation.js group by gender even when Class is blank.
      gender: letter ?? "",
    });
  }

  return { rows, errors, warnings };
}

/**
 * @param {OutputRow} row
 * @returns {string[]}
 */
export function rowToCsvArray(row) {
  return [
    row.familyName,
    row.givenName,
    row.familyName2,
    row.givenName2,
    row.noc,
    row.birthdate,
    row.club,
    row.classId,
    row.category,
  ];
}

export function normalizeClassToken(token) {
  return token.trim().toUpperCase().replace(/[\s-]+/g, "");
}

// Event names some JustGo forms use instead of a boat-type token, mapped to
// the class suffix the gender letter is prefixed onto (keys are already
// normalized: upper-cased, whitespace/hyphens removed).
const EVENT_TOKEN_ALIASES = new Map([
  ["KAYAKCROSS", "X1"],
  ["KX", "X1"],
  ["WILDWATER", "WC"],
  ["WILDWATEREVENT", "WC"],
]);

/** Maps an event name like "Kayak Cross" to its class suffix ("X1"). */
export function canonicalizeEventToken(normalizedToken) {
  return EVENT_TOKEN_ALIASES.get(normalizedToken) ?? normalizedToken;
}

/**
 * Team events ("K1 Teams Event", "C1 Team", ...) aren't imported: JustGo's
 * team member columns are free text ("see <name>", "TBC"), so teams
 * are built by hand in Canoe123.
 */
export function isTeamEventToken(normalizedToken) {
  return /^(K1|C1|C2)TEAMS?(EVENT)?$/.test(normalizedToken);
}

function warnTeamEventSkipped(record, token, ctx) {
  const notes = record.teamMemberNotes ?? [];
  const teamInfo = notes.length > 0 ? ` Team members given: ${notes.map((n) => `"${n}"`).join(", ")}.` : "";
  ctx.warnings.push(
    issue(
      record,
      "Class",
      token,
      `"${token}" not imported — team events must be set up by hand in Canoe123.${teamInfo}`,
      "warning"
    )
  );
}

export function genderLetter(gender) {
  const g = (gender ?? "").trim().toLowerCase();
  if (g === "male") return "M";
  if (g === "female") return "W";
  return null;
}

export function normalizeName(first, last) {
  return `${first} ${last}`.trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildNameIndex(records) {
  const index = new Map();
  for (const record of records) {
    const key = normalizeName(record.firstName, record.lastName);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(record);
  }
  return index;
}

function processSolo(record, classToken, ctx) {
  const letter = genderLetter(record.gender);
  if (!letter) {
    ctx.errors.push(
      issue(record, "Gender", record.gender, `Unrecognized gender "${record.gender}" (expected Male/Female).`)
    );
    return;
  }

  const classId = letter + classToken;
  const classDef = ctx.classesConfig.classes.get(classId);
  if (!classDef) {
    ctx.errors.push(issue(record, "Class", classId, `Class "${classId}" is not a recognized class.`));
    return;
  }

  const dob = parseAustralianDate(record.dob);
  if (!dob) {
    ctx.errors.push(issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}".`));
    return;
  }

  // Computed whenever a race year is available, even for classes with no
  // categories — bibAllocation.js (FR19) sorts youngest-first using this,
  // not just the category id, since not every class has one.
  const age = ctx.classesConfig.competitionYear == null ? null : ctx.classesConfig.competitionYear - dob.year;

  // Some classes (e.g. team/forerunner/mixed-double classes) have no
  // categories defined at all — there's nothing to compute an age bracket
  // against, so those paddlers simply get no category, not an error.
  let category = null;
  if (classDef.categories.length > 0) {
    if (age == null) {
      ctx.errors.push(issue(record, "Race year", undefined, "No race year was selected."));
      return;
    }

    category = findCategory(classDef, age);
    if (!category) {
      ctx.errors.push(
        issue(record, "Category", String(age), `No category in class "${classId}" covers age ${age}.`)
      );
      return;
    }
  }

  let outClassId = classId;
  if (ctx.classesConfig.splitKayakCrossU15 && KAYAK_CROSS_SPLIT.has(classId)) {
    const split = splitKayakCross(record, classId, age, ctx.errors);
    if (!split) return;
    outClassId = split.classId;
    category = { catId: split.catId };
  }

  const noc = countryNameToNoc(record.country);
  if (record.country && !noc) {
    ctx.warnings.push(
      issue(record, "Country", record.country, `Country "${record.country}" has no known NOC code; Ctry left blank.`, "warning")
    );
  }

  ctx.rows.push({
    familyName: record.lastName,
    givenName: record.firstName,
    familyName2: "",
    givenName2: "",
    noc: noc ?? "",
    birthdate: formatIsoDate(dob),
    club: resolveClub(record, ctx),
    classId: outClassId,
    category: category ? category.catId : "",
    categoryAge: age,
  });
}

function processC2(record, nameIndex, consumedC2, ctx) {
  if (consumedC2.has(record)) return; // already paired via a partner's row

  const partnerNameRaw = record.c2PartnerName;
  if (!partnerNameRaw) {
    ctx.errors.push(
      issue(record, "C2 Partner Name", undefined, "C2 class selected but no partner name was given.")
    );
    return;
  }

  const key = partnerNameRaw.trim().toLowerCase().replace(/\s+/g, " ");
  const candidates = (nameIndex.get(key) ?? []).filter((r) => r !== record);

  if (candidates.length === 0) {
    ctx.errors.push(
      issue(record, "C2 Partner Name", partnerNameRaw, `C2 partner "${partnerNameRaw}" was not found among the entries.`)
    );
    return;
  }
  if (candidates.length > 1) {
    ctx.errors.push(
      issue(
        record,
        "C2 Partner Name",
        partnerNameRaw,
        `C2 partner name "${partnerNameRaw}" matches multiple entries; cannot determine which one.`
      )
    );
    return;
  }

  const partner = candidates[0];
  if (consumedC2.has(partner)) {
    ctx.errors.push(
      issue(record, "C2 Partner Name", partnerNameRaw, `C2 partner "${partnerNameRaw}" is already paired with someone else.`)
    );
    return;
  }

  const letter = genderLetter(record.gender);
  if (!letter) {
    ctx.errors.push(
      issue(record, "Gender", record.gender, `Unrecognized gender "${record.gender}" (expected Male/Female).`)
    );
    return;
  }
  const partnerLetter = genderLetter(partner.gender);
  if (!partnerLetter) {
    ctx.errors.push(
      issue(partner, "Gender", partner.gender, `Unrecognized gender "${partner.gender}" (expected Male/Female).`)
    );
    return;
  }

  // Same-gender crews race MC2/WC2; mixed crews race XC2.
  const crewClassId = letter === partnerLetter ? letter + "C2" : "XC2";
  const classDef = ctx.classesConfig.classes.get(crewClassId);
  if (!classDef) {
    ctx.errors.push(issue(record, "Class", crewClassId, `Class "${crewClassId}" is not a recognized class.`));
    return;
  }

  const dobA = parseAustralianDate(record.dob);
  if (!dobA) {
    ctx.errors.push(issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}".`));
    return;
  }
  const dobB = parseAustralianDate(partner.dob);
  if (!dobB) {
    ctx.errors.push(issue(partner, "DOB", partner.dob, `Unparseable birthdate "${partner.dob}".`));
    return;
  }

  // Computed whenever a race year is available, even for classes with no
  // categories — see the matching comment in processSolo.
  const olderBirthYear = Math.min(dobA.year, dobB.year);
  const age = ctx.classesConfig.competitionYear == null ? null : ctx.classesConfig.competitionYear - olderBirthYear;

  // As with solo classes, a crew class with no categories defined (e.g.
  // Mixed C2 in the canonical set) simply has no category, not an error.
  let category = null;
  if (classDef.categories.length > 0) {
    if (age == null) {
      ctx.errors.push(issue(record, "Race year", undefined, "No race year was selected."));
      return;
    }

    category = findCategory(classDef, age);
    if (!category) {
      ctx.errors.push(
        issue(record, "Category", String(age), `No category in class "${crewClassId}" covers age ${age}.`)
      );
      return;
    }
  }

  consumedC2.add(record);
  consumedC2.add(partner);

  // The partner named someone else as *their* C2 partner — paired anyway
  // (first come, first served) but worth a check.
  if (partner.c2PartnerName && normalizeName(partner.c2PartnerName, "") !== normalizeName(record.firstName, record.lastName)) {
    ctx.warnings.push(
      issue(
        partner,
        "C2 Partner Name",
        partner.c2PartnerName,
        `Paired in C2 with "${record.firstName} ${record.lastName}" (who named them), but they named "${partner.c2PartnerName}" as their partner.`,
        "warning"
      )
    );
  }

  const noc = countryNameToNoc(record.country);
  if (record.country && !noc) {
    ctx.warnings.push(
      issue(record, "Country", record.country, `Country "${record.country}" has no known NOC code; Ctry left blank.`, "warning")
    );
  }

  ctx.rows.push({
    familyName: record.lastName,
    givenName: record.firstName,
    familyName2: partner.lastName,
    givenName2: partner.firstName,
    noc: noc ?? "",
    birthdate: formatIsoDate(dobA),
    club: resolveClub(record, ctx),
    classId: crewClassId,
    category: category ? category.catId : "",
    categoryAge: age,
  });
}

/**
 * Kayak Cross U15/Open split: picks the U15 or Open class (and its single
 * category) by age in the race year. Returns null after recording an error
 * when there's no age to go on.
 */
function splitKayakCross(record, classId, age, errors) {
  if (age == null) {
    errors.push(issue(record, "Race year", undefined, "No race year was selected (needed to split Kayak Cross into U15/Open)."));
    return null;
  }
  const split = KAYAK_CROSS_SPLIT.get(classId);
  return age <= KAYAK_CROSS_U15_MAX_AGE ? split.u15 : split.open;
}

function resolveClub(record, ctx) {
  const { club, unknownClubIds } = resolveClubField(record.organisation, ctx.clubAbbreviations);
  for (const clubId of unknownClubIds) {
    ctx.warnings.push(
      issue(
        record,
        "Club",
        clubId,
        `Club ID "${clubId}" is not in the club abbreviation directory; using the club name instead.`,
        "warning"
      )
    );
  }
  return club;
}

function formatIsoDate({ year, month, day }) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

function issue(record, field, derivedValue, message, severity = "error") {
  return {
    severity,
    sourceRowIndex: record.sourceRowIndex,
    person: `${record.firstName} ${record.lastName}`.trim(),
    field,
    derivedValue,
    message,
  };
}
