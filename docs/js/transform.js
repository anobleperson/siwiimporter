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
import { resolveSchoolCode } from "./schools.js";
import { findCategory } from "./categories.js";
import { KAYAK_CROSS_AGE_GROUPS, KAYAK_CROSS_SPLIT, KAYAK_CROSS_U15_MAX_AGE, fiveYearMastersCatId } from "./canonicalClasses.js";
import { countryNameToNoc } from "./noc.js";

// One column layout for the preview, CSV download and clipboard. Labels
// match Canoe123's Import tab column chooser. The 2nd-name columns sit
// AFTER Class on purpose: Canoe123 reads a row's cells left to right, and
// with "2nd C2 Name in 2nd row" on, reading the Class cell copies the next
// row's names into the 2nd-name fields — the 2nd-name columns, read
// afterwards, then overwrite that with the intended partner.
export const OUTPUT_HEADER = [
  "Family Name",
  "G.Name",
  "Ctry.",
  "Birthdate",
  "Club",
  "Class",
  "2nd Family Name",
  "2nd G. Name",
  "Category",
];

export const BIB_HEADER = "Bib\\No.";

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
 * @property {string} [ranking] - Canoe123 Ranking (see rankings.js)
 * @property {"M"|"W"|""} [gender] - set by people-only mode (FR20) so bib
 *   allocation can still group by gender when Class is blank.
 */

/**
 * @param {import("./justgo.js").JustGoRecord[]} records
 * @param {{classes: Map<string, import("./categories.js").ClassDef>, competitionYear: number, splitKayakCrossU15?: boolean, fiveYearMasters?: boolean, schoolInCountry?: boolean}} classesConfig
 * @returns {{rows: OutputRow[], errors: Issue[], warnings: Issue[]}}
 */
export function generateImportRows(records, classesConfig) {
  const rows = [];
  const errors = [];
  const warnings = [];
  const c2Plan = planC2Crews(records);
  const schoolInCountry = Boolean(classesConfig.schoolInCountry);

  // Disambiguation (FR10) is scoped to this event's actual participants —
  // records with no class tokens never produce a Club output cell, so their
  // club memberships mustn't influence whether another club's abbreviation
  // gets a "-<club number>" suffix.
  const competingClubIds = records
    .filter((record) => record.classTokens.length > 0)
    .flatMap((r) => shownClubIds(r, schoolInCountry));
  const clubAbbreviations = buildScopedAbbreviations(competingClubIds);

  const ctx = { classesConfig, rows, errors, warnings, clubAbbreviations, schoolInCountry };
  const c2Done = new Set();

  for (const record of records) {
    if (record.classTokens.length === 0) continue; // not competing, silent skip

    for (const token of record.classTokens) {
      const normalized = canonicalizeEventToken(normalizeClassToken(token));
      if (isTeamEventToken(normalized)) {
        warnTeamEventSkipped(record, token, ctx);
      } else if (isNonSlalomEventToken(normalized)) {
        warnNonSlalomEventSkipped(record, token, ctx);
      } else if (normalized === "C2") {
        // A paddler can tick more than one C2 class (e.g. Women's C2 and
        // Mixed C2) but only has one crew; a second row would be a duplicate
        // that Canoe123 rejects as "already existed".
        if (!c2Done.has(record)) processC2(record, c2Plan, ctx);
        c2Done.add(record);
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
 * @param {{classes: Map<string, import("./categories.js").ClassDef>, competitionYear: number, boatType: string, splitKayakCrossU15?: boolean, fiveYearMasters?: boolean, schoolInCountry?: boolean}} config
 * @returns {{rows: OutputRow[], errors: Issue[], warnings: Issue[]}}
 */
export function generatePeopleOnlyRows(records, config) {
  const rows = [];
  const errors = [];
  const warnings = [];
  const schoolInCountry = Boolean(config.schoolInCountry);
  const clubAbbreviations = buildScopedAbbreviations(records.flatMap((r) => shownClubIds(r, schoolInCountry)));
  const ctx = { classesConfig: config, rows, errors, warnings, clubAbbreviations, schoolInCountry };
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
    } else if (config.kayakCrossAgeGroups && KAYAK_CROSS_AGE_GROUPS.has(classId)) {
      const group = kayakCrossAgeGroup(record, classId, age, Boolean(dob), errors);
      if (group) {
        classId = group.classId;
        category = { catId: group.classId };
      }
    }
    if (config.fiveYearMasters && category) {
      const catId = fiveYearMastersCatId(classId, age);
      if (catId) category = { catId };
    }

    rows.push({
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
    row.noc,
    row.birthdate,
    row.club,
    row.classId,
    row.familyName2,
    row.givenName2,
    row.category,
  ];
}

/**
 * Same substring test Canoe123 applies to the Class cell on import
 * (frmCanoe123.cs, toolImportSavetoParticipants_Click).
 */
export function isC2Class(classId) {
  const value = String(classId ?? "");
  return value.includes("C2") || value.includes("C 2") || value.includes("C-2");
}

/**
 * Stable-moves every C2-class crew to the end of the list, so crews are
 * easy to find in the preview, download and clipboard. Run after bib
 * allocation so bib numbers are unaffected.
 */
export function moveC2RowsToEnd(rows) {
  return [...rows.filter((row) => !isC2Class(row.classId)), ...rows.filter((row) => isC2Class(row.classId))];
}

/**
 * Does this row get a partner row under it? Every C2-class row does, even
 * with no partner known: with "2nd C2 Name in 2nd row" on, Canoe123 treats
 * the row after ANY C2-class row as the partner and skips it, so without
 * this row it would swallow the next real entry (and its bib).
 */
export function needsPartnerRow(row) {
  return isC2Class(row.classId) || Boolean(row.familyName2 || row.givenName2);
}

/**
 * The partner row: the partner's names in Family Name / G.Name, everything
 * else blank. With the Canoe123 toggle on it's consumed as the partner
 * (then overridden by the 2nd-name columns); with it off, its blank Class
 * means Canoe123 ignores it. Either way it's never saved as an entry.
 */
export function partnerRowArray(row, width) {
  const cells = [row.familyName2, row.givenName2];
  while (cells.length < width) cells.push("");
  return cells;
}

/**
 * Header + data rows (each C2 crew followed by its partner row) for the
 * preview and the CSV download.
 * @returns {{cells: string[], isPartnerRow: boolean}[]}
 */
export function buildOutputTable(rows, bibEnabled, rankingEnabled = false) {
  // Ranking sits after Bib, as in the clipboard, so the Bib column is kept
  // (blank) when only rankings are on.
  const withBib = bibEnabled || rankingEnabled;
  const header = [...OUTPUT_HEADER];
  if (withBib) header.push(BIB_HEADER);
  if (rankingEnabled) header.push("Ranking");
  const table = [{ cells: header, isPartnerRow: false }];
  for (const row of rows) {
    const cells = rowToCsvArray(row);
    if (withBib) cells.push(String(row.bib ?? ""));
    if (rankingEnabled) cells.push(String(row.ranking ?? ""));
    table.push({ cells, isPartnerRow: false });
    if (needsPartnerRow(row)) table.push({ cells: partnerRowArray(row, header.length), isPartnerRow: true });
  }
  return table;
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

// Gendered event names ("Women's K1", "Men's Kayak Cross", "Mixed C2"), as
// used by the 2027 Nationals v1 entry form. The gender word is dropped: the
// class letter comes from the paddler's Gender (and, for C2, the crew).
const GENDERED_EVENT_PREFIX = /^(WOMEN|MEN|MIXED)'?S?(?=.)/;

/** Maps an event name like "Kayak Cross" to its class suffix ("X1"). */
export function canonicalizeEventToken(normalizedToken) {
  const token = normalizedToken.replace(GENDERED_EVENT_PREFIX, "");
  return EVENT_TOKEN_ALIASES.get(token) ?? token;
}

/**
 * Team events ("K1 Teams Event", "C1 Team", ...) aren't imported: JustGo's
 * team member columns are free text ("see <name>", "TBC"), so teams
 * are built by hand in Canoe123.
 */
export function isTeamEventToken(normalizedToken) {
  return /^(K1|C1|C2)?TEAMS?(EVENT)?$/.test(normalizedToken);
}

/**
 * Events entered on the same form that aren't timed in Canoe123 (e.g.
 * "Canoe Freestyle - Jam Session" on the 2027 Nationals form).
 */
export function isNonSlalomEventToken(normalizedToken) {
  return /FREESTYLE|JAMSESSION/.test(normalizedToken);
}

function warnNonSlalomEventSkipped(record, token, ctx) {
  ctx.warnings.push(
    issue(record, "Class", token, `"${token}" not imported — it isn't a Canoe123 slalom/kayak cross event.`, "warning")
  );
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
  } else if (ctx.classesConfig.kayakCrossAgeGroups && KAYAK_CROSS_AGE_GROUPS.has(classId)) {
    const group = kayakCrossAgeGroup(record, classId, age, Boolean(dob), errors);
    if (group) {
      classId = group.classId;
      category = { catId: group.classId };
    }
  }
  if (ctx.classesConfig.fiveYearMasters && category) {
    const catId = fiveYearMastersCatId(classId, age);
    if (catId) category = { catId };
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

function hasC2Token(record) {
  return record.classTokens.some((token) => canonicalizeEventToken(normalizeClassToken(token)) === "C2");
}

// Partner-name answers that mean "not decided yet" ("TBC", "To be
// confirmed", "Unknown at this stage", ...). Treated as no partner, so they
// never end up in Canoe123 as the partner's name.
const PARTNER_PLACEHOLDER = /^(tb[acd]|to be (confirmed|advised|decided|announced)|un\w{0,3}own( at this stage)?|n\/?a|none|not sure|\?+|-+)\.?$/i;

/** The C2 partner name as typed, or "" if blank or a placeholder. */
export function typedPartnerName(record) {
  const raw = (record.c2PartnerName ?? "").trim().replace(/\s+/g, " ");
  return PARTNER_PLACEHOLDER.test(raw) ? "" : raw;
}

/**
 * One paddler can have several rows — the athlete entry plus camping or
 * social event tickets — so a name match only counts rows that entered an
 * event, when any did.
 */
function preferCompetingRecords(candidates) {
  const competing = candidates.filter((r) => r.classTokens.length > 0);
  return competing.length > 0 ? competing : candidates;
}

/**
 * Looks up the partner a C2 entrant typed. A full-name match wins; a single
 * word that matches no full name falls back to a first-name match, accepted
 * only when exactly one other entrant has that first name.
 * @returns {{partner: object|null, viaFirstName?: boolean, problem?: [string|undefined, string]}}
 */
function lookupC2Partner(record, nameIndex, firstNameIndex) {
  const raw = typedPartnerName(record);
  if (!raw) {
    const given = (record.c2PartnerName ?? "").trim();
    const what = given ? `only "${given}" was given as the partner` : "no partner name was given";
    return { partner: null, problem: [given || undefined, `C2 class selected but ${what}`] };
  }

  const key = raw.toLowerCase().replace(/\s+/g, " ");
  let candidates = (nameIndex.get(key) ?? []).filter((r) => r !== record);
  let viaFirstName = false;
  if (candidates.length === 0 && !key.includes(" ")) {
    candidates = (firstNameIndex.get(key) ?? []).filter((r) => r !== record);
    viaFirstName = true;
  }
  candidates = preferCompetingRecords(candidates);
  if (candidates.length === 0) {
    return { partner: null, problem: [raw, `C2 partner "${raw}" was not found among the entries`] };
  }
  if (candidates.length > 1) {
    return { partner: null, problem: [raw, `C2 partner name "${raw}" matches multiple entries; cannot determine which one`] };
  }
  return { partner: candidates[0], viaFirstName };
}

/**
 * Works out every C2 crew before any row is emitted, so a crew is formed
 * whichever of the two paddlers named the other — including when only one
 * of them did (the other left the partner field blank or typo'd it).
 * Mutual pairings are settled first, then one-sided ones in file order.
 * The crew's row comes from whichever paddler appears first in the file.
 */
function planC2Crews(records) {
  const nameIndex = buildNameIndex(records);
  const firstNameIndex = new Map();
  for (const record of records) {
    const key = (record.firstName ?? "").trim().toLowerCase();
    if (!key) continue;
    if (!firstNameIndex.has(key)) firstNameIndex.set(key, []);
    firstNameIndex.get(key).push(record);
  }

  const entrants = records.filter(hasC2Token);
  const lookups = new Map(entrants.map((r) => [r, lookupC2Partner(r, nameIndex, firstNameIndex)]));
  const order = new Map(records.map((r, i) => [r, i]));
  const partnerOf = new Map();

  const pair = (a, b) => {
    partnerOf.set(a, b);
    partnerOf.set(b, a);
  };
  for (const record of entrants) {
    const { partner } = lookups.get(record);
    if (partner && !partnerOf.has(record) && !partnerOf.has(partner) && lookups.get(partner)?.partner === record) {
      pair(record, partner);
    }
  }
  for (const record of entrants) {
    const { partner } = lookups.get(record);
    if (partner && !partnerOf.has(record) && !partnerOf.has(partner)) pair(record, partner);
  }

  return { lookups, partnerOf, order };
}

function processC2(record, plan, ctx) {
  const { errors } = ctx;
  const partner = plan.partnerOf.get(record) ?? null;
  // The crew is emitted once, from whichever paddler comes first in the file.
  // (A partner who didn't enter C2 themselves never reaches here, so the
  // entrant who named them always emits the crew.)
  if (partner && hasC2Token(partner) && plan.order.get(partner) < plan.order.get(record)) return;

  const lookup = plan.lookups.get(record);
  const partnerNameRaw = typedPartnerName(record);
  let partnerProblem = null; // [field value, message start]
  if (!partner) {
    partnerProblem = lookup.problem ?? [partnerNameRaw, `C2 partner "${partnerNameRaw}" is already paired with someone else`];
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

  if (partner) warnAboutCrewPairing(record, partner, plan, ctx);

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

// Pairings worth a second look: a partner matched on first name only, or a
// paddler paired with someone other than the partner they named (first
// come, first served).
function warnAboutCrewPairing(a, b, plan, ctx) {
  for (const [member, other] of [[a, b], [b, a]]) {
    const lookup = plan.lookups.get(member);
    const typed = typedPartnerName(member);
    if (!typed) continue;
    const otherName = `${other.firstName} ${other.lastName}`;
    let message = null;
    if (lookup?.partner === other && lookup.viaFirstName) {
      message = `C2 partner "${typed}" matched to "${otherName}" by first name only; check this is the right paddler.`;
    } else if (lookup?.partner !== other) {
      message = `Paired in C2 with "${otherName}" (who named them), but they named "${typed}" as their partner.`;
    }
    if (message) ctx.warnings.push(issue(member, "C2 Partner Name", typed, message, "warning"));
  }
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

/**
 * Kayak Cross age groups: picks the class (and its single category, same id)
 * for the paddler's age in the race year. Returns null when there's no age to
 * go on or no group covers it, leaving the paddler in the ungrouped class.
 */
function kayakCrossAgeGroup(record, classId, age, haveDob, errors) {
  if (age == null) {
    if (haveDob) {
      errors.push(
        issue(record, "Race year", undefined, `No race year was selected (needed for Kayak Cross age groups); imported as ${classId} with Category left blank.`)
      );
    }
    return null;
  }
  const group = KAYAK_CROSS_AGE_GROUPS.get(classId).find((g) => age >= g.firstYear && age <= g.lastYear);
  if (!group) {
    errors.push(issue(record, "Category", String(age), `No Kayak Cross age group in class "${classId}" covers age ${age}; imported as ${classId} with Category left blank.`));
  }
  return group ?? null;
}

function resolveNoc(record, ctx) {
  if (ctx.schoolInCountry) {
    const school = resolveSchoolCode(record.representingSchool);
    if (school.status !== "matched") warnUnknownSchool(record, ctx, "Ctry.", "Ctry. is left blank");
    return school.code;
  }
  const noc = countryNameToNoc(record.country);
  if (record.country && !noc) {
    ctx.warnings.push(
      issue(record, "Country", record.country, `Country "${record.country}" has no known NOC code; Ctry left blank.`, "warning")
    );
  }
  return noc ?? "";
}

// A school answer that isn't blank but isn't in the school list. Once per
// paddler, not once per class row.
function warnUnknownSchool(record, ctx, field, fallback) {
  if (resolveSchoolCode(record.representingSchool).status !== "unknown") return;
  ctx.schoolWarned ??= new Set();
  if (ctx.schoolWarned.has(record)) return;
  ctx.schoolWarned.add(record);
  ctx.warnings.push(
    issue(
      record,
      field,
      record.representingSchool,
      `School they are representing ("${record.representingSchool}") has no school code; ${fallback}.`,
      "warning"
    )
  );
}

// The club IDs that can appear in this record's Club cell: none when a school
// code replaces them (FR10b), unless the school goes in Ctry. instead (FR10c).
function shownClubIds(record, schoolInCountry) {
  if (!schoolInCountry && resolveSchoolCode(record.representingSchool).status === "matched") return [];
  return extractClubIds(record.organisation, record.representingClub);
}

function resolveClub(record, ctx) {
  if (!ctx.schoolInCountry) {
    const school = resolveSchoolCode(record.representingSchool);
    if (school.status === "matched") return school.code;
    warnUnknownSchool(record, ctx, "Club", "their club is used instead");
  }

  const { club, unknownClubIds, representingStatus } = resolveClubField(
    record.organisation,
    ctx.clubAbbreviations,
    record.representingClub
  );
  // Once per paddler, not once per class row.
  ctx.representingWarned ??= new Set();
  if ((representingStatus === "unmatched" || representingStatus === "ambiguous") && !ctx.representingWarned.has(record)) {
    ctx.representingWarned.add(record);
    const why = representingStatus === "unmatched" ? "doesn't match any" : "matches more than one";
    ctx.warnings.push(
      issue(
        record,
        "Club",
        record.representingClub,
        `Club they are representing ("${record.representingClub}") ${why} of their club memberships; used ${club}.`,
        "warning"
      )
    );
  }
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
