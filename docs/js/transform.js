// Core cross-reference pipeline: JustGo records + class/category config ->
// Canoe123 import rows. Pure, DOM-free.
//
// Design: never early-return on a per-row/per-token problem. Every issue is
// collected into `errors` (something was left blank or guessed) or
// `warnings` (minor) so the caller can show everything in one pass. Errors
// don't block the file: the row is still produced with the problem fields
// left blank or best-guessed, and the error says which field and why.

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
      errors.push(issue(record, "Class", classId, `Class "${classId}" is not a recognized class; imported with Class left blank.`));
      classId = "";
    }

    const dob = parseAustralianDate(record.dob);
    if (!dob) {
      const needsCategory = Boolean(classDef && classDef.categories.length > 0);
      const message = `Unparseable birthdate "${record.dob}"; Birthdate left blank.`;
      if (needsCategory) {
        errors.push(issue(record, "DOB", record.dob, message.replace("Birthdate left", "Birthdate and Category left")));
      } else {
        warnings.push(issue(record, "DOB", record.dob, message, "warning"));
      }
    }

    const age = dob && config.competitionYear != null ? config.competitionYear - dob.year : null;
    let category = classId ? resolveCategory(record, classId, classDef, age, Boolean(dob), errors) : null;

    if (config.splitKayakCrossU15 && KAYAK_CROSS_SPLIT.has(classId)) {
      const split = splitKayakCross(record, classId, age, Boolean(dob), errors);
      if (split) {
        classId = split.classId;
        category = { catId: split.catId };
      }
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

// Every problem below is reported as an error, but the row is still
// produced with whatever could be worked out (problem fields left blank),
// so one bad entry never stops the rest of the file being downloaded.

function processSolo(record, classToken, ctx) {
  const { errors } = ctx;
  const letter = genderLetter(record.gender);
  let classId = "";
  if (letter) {
    classId = letter + classToken;
  } else {
    errors.push(
      issue(record, "Gender", record.gender, `Unrecognized gender "${record.gender}" (expected Male/Female); imported with Class left blank.`)
    );
  }

  const classDef = classId ? ctx.classesConfig.classes.get(classId) : null;
  if (classId && !classDef) {
    errors.push(issue(record, "Class", classId, `Class "${classId}" is not a recognized class; imported with Class left blank.`));
    classId = "";
  }

  const dob = parseAustralianDate(record.dob);
  if (!dob) {
    errors.push(
      issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}"; imported with Birthdate and Category left blank.`)
    );
  }

  // Computed whenever a race year is available, even for classes with no
  // categories — bibAllocation.js (FR19) sorts youngest-first using this,
  // not just the category id, since not every class has one.
  const competitionYear = ctx.classesConfig.competitionYear;
  const age = dob && competitionYear != null ? competitionYear - dob.year : null;

  // Some classes (e.g. team/forerunner/mixed-double classes) have no
  // categories defined at all — those paddlers simply get no category.
  let category = classId ? resolveCategory(record, classId, classDef, age, Boolean(dob), errors) : null;

  if (ctx.classesConfig.splitKayakCrossU15 && KAYAK_CROSS_SPLIT.has(classId)) {
    const split = splitKayakCross(record, classId, age, Boolean(dob), errors);
    if (split) {
      classId = split.classId;
      category = { catId: split.catId };
    }
  }

  ctx.rows.push({
    familyName: record.lastName,
    givenName: record.firstName,
    familyName2: "",
    givenName2: "",
    noc: resolveNoc(record, ctx),
    birthdate: dob ? formatIsoDate(dob) : "",
    club: resolveClub(record, ctx),
    classId,
    category: category ? category.catId : "",
    categoryAge: age,
  });
}

function processC2(record, nameIndex, consumedC2, ctx) {
  if (consumedC2.has(record)) return; // already paired via a partner's row
  const { errors } = ctx;

  // Find the partner. If that fails, the row is still imported with the
  // partner name exactly as typed in the 2nd name columns.
  const partnerNameRaw = (record.c2PartnerName ?? "").trim();
  let partner = null;
  let partnerProblem = null; // [field value, message start]
  if (!partnerNameRaw) {
    partnerProblem = [undefined, "C2 class selected but no partner name was given"];
  } else {
    const key = partnerNameRaw.toLowerCase().replace(/\s+/g, " ");
    const candidates = (nameIndex.get(key) ?? []).filter((r) => r !== record);
    if (candidates.length === 0) {
      partnerProblem = [partnerNameRaw, `C2 partner "${partnerNameRaw}" was not found among the entries`];
    } else if (candidates.length > 1) {
      partnerProblem = [partnerNameRaw, `C2 partner name "${partnerNameRaw}" matches multiple entries; cannot determine which one`];
    } else if (consumedC2.has(candidates[0])) {
      partnerProblem = [partnerNameRaw, `C2 partner "${partnerNameRaw}" is already paired with someone else`];
    } else {
      partner = candidates[0];
    }
  }

  const letter = genderLetter(record.gender);
  if (!letter) {
    errors.push(
      issue(record, "Gender", record.gender, `Unrecognized gender "${record.gender}" (expected Male/Female); imported with Class left blank.`)
    );
  }
  const partnerLetter = partner ? genderLetter(partner.gender) : null;
  if (partner && !partnerLetter) {
    errors.push(
      issue(partner, "Gender", partner.gender, `Unrecognized gender "${partner.gender}" (expected Male/Female); crew imported with Class left blank.`)
    );
  }

  // Same-gender crews race MC2/WC2; mixed crews race XC2. With no partner
  // to go on, assume a same-gender crew.
  let crewClassId = "";
  if (letter && partner && partnerLetter) crewClassId = letter === partnerLetter ? letter + "C2" : "XC2";
  else if (letter && !partner) crewClassId = letter + "C2";

  if (partnerProblem) {
    const how = partnerNameRaw ? `imported with the partner name as given` : `imported without a partner`;
    const cls = crewClassId ? ` and Class ${crewClassId} (assumes a same-gender crew)` : "";
    errors.push(issue(record, "C2 Partner Name", partnerProblem[0], `${partnerProblem[1]}; ${how}${cls}.`));
  }

  const classDef = crewClassId ? ctx.classesConfig.classes.get(crewClassId) : null;
  if (crewClassId && !classDef) {
    errors.push(issue(record, "Class", crewClassId, `Class "${crewClassId}" is not a recognized class; imported with Class left blank.`));
    crewClassId = "";
  }

  const dobA = parseAustralianDate(record.dob);
  if (!dobA) {
    errors.push(issue(record, "DOB", record.dob, `Unparseable birthdate "${record.dob}"; imported with Birthdate left blank.`));
  }
  const dobB = partner ? parseAustralianDate(partner.dob) : null;
  if (partner && !dobB) {
    errors.push(issue(partner, "DOB", partner.dob, `Unparseable birthdate "${partner.dob}"; crew age worked out from the other paddler only.`));
  }

  // The older paddler sets the crew's age. Computed whenever a race year
  // is available — see the matching comment in processSolo.
  const birthYears = [dobA, dobB].filter(Boolean).map((d) => d.year);
  const competitionYear = ctx.classesConfig.competitionYear;
  const age = birthYears.length > 0 && competitionYear != null ? competitionYear - Math.min(...birthYears) : null;

  const category = crewClassId
    ? resolveCategory(record, crewClassId, classDef, age, birthYears.length > 0, errors)
    : null;

  consumedC2.add(record);
  if (partner) consumedC2.add(partner);

  // The partner named someone else as *their* C2 partner — paired anyway
  // (first come, first served) but worth a check.
  if (partner && partner.c2PartnerName && normalizeName(partner.c2PartnerName, "") !== normalizeName(record.firstName, record.lastName)) {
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

  // Unmatched partner: first word as given name, the rest as family name.
  const [typedGiven = "", ...typedFamily] = partnerNameRaw ? partnerNameRaw.split(/\s+/) : [];

  ctx.rows.push({
    familyName: record.lastName,
    givenName: record.firstName,
    familyName2: partner ? partner.lastName : typedFamily.join(" "),
    givenName2: partner ? partner.firstName : typedGiven,
    noc: resolveNoc(record, ctx),
    birthdate: dobA ? formatIsoDate(dobA) : "",
    club: resolveClub(record, ctx),
    classId: crewClassId,
    category: category ? category.catId : "",
    categoryAge: age,
  });
}

/**
 * Category for a class with age bands, or null (with an error recorded
 * when one was expected but couldn't be worked out). A missing birthdate
 * has already been reported by the caller.
 */
function resolveCategory(record, classId, classDef, age, haveDob, errors) {
  if (!classDef || classDef.categories.length === 0 || !haveDob) return null;
  if (age == null) {
    errors.push(issue(record, "Race year", undefined, "No race year was selected; imported with Category left blank."));
    return null;
  }
  const category = findCategory(classDef, age);
  if (!category) {
    errors.push(
      issue(record, "Category", String(age), `No category in class "${classId}" covers age ${age}; imported with Category left blank.`)
    );
  }
  return category;
}

/**
 * Kayak Cross U15/Open split: picks the U15 or Open class (and its single
 * category) by age in the race year. Returns null when there's no age to
 * go on, leaving the paddler in the unsplit class with no category.
 */
function splitKayakCross(record, classId, age, haveDob, errors) {
  if (age == null) {
    if (haveDob) {
      errors.push(
        issue(record, "Race year", undefined, `No race year was selected (needed to split Kayak Cross into U15/Open); imported as ${classId} with Category left blank.`)
      );
    }
    return null;
  }
  const split = KAYAK_CROSS_SPLIT.get(classId);
  return age <= KAYAK_CROSS_U15_MAX_AGE ? split.u15 : split.open;
}

function resolveNoc(record, ctx) {
  const noc = countryNameToNoc(record.country);
  if (record.country && !noc) {
    ctx.warnings.push(
      issue(record, "Country", record.country, `Country "${record.country}" has no known NOC code; Ctry left blank.`, "warning")
    );
  }
  return noc ?? "";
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
