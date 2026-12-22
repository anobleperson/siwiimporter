// JustGo attendee CSV adapter. Pure, DOM-free.
//
// The fixed columns (name, DOB, gender, ...) are read by position, and
// assertStableHeader() sanity-checks a handful of them as cheap insurance
// against a JustGo export layout change going undetected. TicketName and
// Organisation sit further along and have moved between exports (15/35 in the
// standard layout, 13/20 in the trimmed 2027 Age Nationals export), so they
// are found by header name, falling back to the standard position.
//
// The registration-form columns (classes, C2 partner, team members) are
// found by header text instead, because they move from event to event: the
// 2025/2026 club forms put classes at column 44 ("Simple Slalom Classes K1
// C1 - Club:Classes"), the 2027 Age Nationals form at 38 ("... Entry v2 -
// NGB:1. Events Entered") and the 2027 Open Nationals form at 45 ("...
// Bradys - NGB:Please select the Canoe Slalom events you with to "). When an
// event's form was revised mid-registration the export carries BOTH
// versions' columns (plus duplicates with a GUID suffix), and a paddler who
// re-entered can have answers in both — so each row reads the newest form
// version it answered.

import { parseCsv } from "./csv.js";
import { CLUB_BASE_ABBREVIATIONS } from "./clubs.js";

export const JUSTGO_COLUMNS = {
  firstName: 0,
  lastName: 1,
  dob: 3,
  gender: 6,
  country: 10,
  // Standard-layout positions; see findNamedColumn.
  ticketName: 15,
  organisation: 35,
  // Fallback only, for a class column whose header matches no known
  // wording — see findClassColumns.
  classes: 44,
};

const CLASS_QUESTION_HEADER = /Events\s*Entered|Canoe\s+Slalom\s+events/i;
const CLASSES_HEADER = /\bClasses\b/i;
const C2_PARTNER_HEADER = /C2\s*Partner/i;
const TEAM_MEMBERS_HEADER = /Team\s*Members?/i;
// "Paddlers Club they are representing" (JustGo form questions) or the
// shorter "Club Representing" of the trimmed 2027 Age Nationals export.
const REPRESENTING_CLUB_HEADER = /Club\s+(?:they\s+are\s+)?representing/i;
const REPRESENTING_SCHOOL_HEADER = /School\s+(?:they\s+are\s+)?representing/i;

/**
 * Form version from a header like "2027 ... - Entry v2 - NGB:..."; 1 when
 * the header names no version.
 * @param {string} h
 */
function formVersion(h) {
  const match = /\bv(\d+)\b/i.exec(h.split(":")[0]);
  return match ? Number(match[1]) : 1;
}

/**
 * Indices of the header columns matching `pattern`, newest form version
 * first (ties keep file order, so a GUID-suffixed duplicate comes after
 * its original).
 * @param {string[]} header
 * @param {RegExp} pattern
 */
function columnsByVersion(header, pattern) {
  return header
    .flatMap((h, i) => (pattern.test(h) ? [i] : []))
    .sort((a, b) => formVersion(header[b]) - formVersion(header[a]) || a - b);
}

/**
 * Candidate class columns, preferred first: every column asking which events
 * were entered (newest form version first), else column 44 when its header
 * says "Classes", else none (people-only export, FR20). Column 44 is never
 * taken on position alone: on other forms it holds unrelated answers.
 * @param {string[]} header
 * @returns {number[]}
 */
export function findClassColumns(header) {
  const matched = columnsByVersion(header, CLASS_QUESTION_HEADER);
  if (matched.length > 0) return matched;
  return CLASSES_HEADER.test(header[JUSTGO_COLUMNS.classes] ?? "") ? [JUSTGO_COLUMNS.classes] : [];
}

/**
 * Index of the column whose header is exactly `name` (ignoring case and
 * surrounding space), else `fallback` — the standard-layout position.
 * @param {string[]} header
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
export function findNamedColumn(header, name, fallback) {
  const index = header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  return index >= 0 ? index : fallback;
}

/**
 * Candidate C2 partner columns, preferred first, found by header text (e.g.
 * "...:C2 Partner Name" or "...:C2 Partners name - if applicable:"). Empty
 * when the form doesn't ask.
 * @param {string[]} header
 * @returns {number[]}
 */
export function findC2PartnerColumns(header) {
  return columnsByVersion(header, C2_PARTNER_HEADER);
}

/**
 * Candidate "Paddlers Club they are representing" columns (2027 Nationals
 * form), newest form version first. Empty when the form doesn't ask.
 * @param {string[]} header
 */
export function findRepresentingClubColumns(header) {
  return columnsByVersion(header, REPRESENTING_CLUB_HEADER);
}

/**
 * Candidate "Paddlers School they are representing" columns, newest form
 * version first. Empty when the form doesn't ask.
 * @param {string[]} header
 */
export function findRepresentingSchoolColumns(header) {
  return columnsByVersion(header, REPRESENTING_SCHOOL_HEADER);
}

/**
 * Indices of free-text team member columns (e.g. "...:K1 Team Members Name
 * (1) - If applicable:"). Team events aren't imported, but these are
 * surfaced in the skip warning to help build teams by hand.
 * @param {string[]} header
 */
export function findTeamMemberColumns(header) {
  return columnsByVersion(header, TEAM_MEMBERS_HEADER);
}

const STABLE_HEADER_CHECKS = [
  [0, "FirstName"],
  [1, "LastName"],
  [3, "DOB"],
  [6, "Gender"],
  [10, "Country"],
];

/**
 * @param {string[]} header
 */
export function assertStableHeader(header) {
  for (const [index, expected] of STABLE_HEADER_CHECKS) {
    const actual = (header[index] ?? "").trim();
    if (actual !== expected) {
      throw new Error(
        `Unexpected JustGo CSV layout: column ${index} is "${actual}", expected "${expected}". ` +
          `The export format may have changed.`
      );
    }
  }
}

/**
 * @typedef {Object} JustGoRecord
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} dob
 * @property {string} gender
 * @property {string} country
 * @property {string} ticketName
 * @property {string} organisation
 * @property {string} representingClub free-text "club they are representing"
 *   answer, used to pick one club for multi-club members (FR10a)
 * @property {string} representingSchool free-text "school they are
 *   representing" answer; a listed school's code replaces the club (FR10b)
 * @property {string[]} classTokens
 * @property {string} c2PartnerName
 * @property {string[]} teamMemberNotes non-blank free-text team member cells
 * @property {number} sourceRowIndex 1-based data-row index, for error messages
 */

/**
 * @param {string} text
 * @returns {JustGoRecord[]}
 */
export function parseJustGoCsv(text) {
  return parseJustGoFile(text).records;
}

/**
 * Like parseJustGoCsv, but also reports whether the export carries a
 * class column at all (FR20). Some events' registration forms have no
 * class question — those files can only be imported in people-only mode.
 * @param {string} text
 * @returns {{records: JustGoRecord[], hasClassColumn: boolean}}
 */
export function parseJustGoFile(text) {
  const rows = parseCsv(text).filter((row) => !isBlankRow(row));
  if (rows.length === 0) {
    throw new Error("JustGo CSV is empty.");
  }
  const [header, ...dataRows] = rows;
  assertStableHeader(header);
  const columns = {
    ticketName: findNamedColumn(header, "TicketName", JUSTGO_COLUMNS.ticketName),
    organisation: findNamedColumn(header, "Organisation", JUSTGO_COLUMNS.organisation),
    classes: findClassColumns(header),
    c2PartnerName: findC2PartnerColumns(header),
    teamMembers: findTeamMemberColumns(header),
    representingClub: findRepresentingClubColumns(header),
    representingSchool: findRepresentingSchoolColumns(header),
  };
  const hasClassColumn = columns.classes.length > 0;
  return { records: dataRows.map((row, i) => toRecord(row, i + 1, columns)), hasClassColumn };
}

/**
 * Distinct non-blank TicketName values, in first-seen order (FR21).
 * @param {JustGoRecord[]} records
 * @returns {string[]}
 */
export function distinctTicketNames(records) {
  return [...new Set(records.map((r) => r.ticketName).filter(Boolean))];
}

function isBlankRow(row) {
  return row.length === 0 || (row.length === 1 && row[0].trim() === "");
}

/**
 * @param {string[]} row
 * @param {number} sourceRowIndex
 * @param {{ticketName: number, organisation: number, classes: number[], c2PartnerName: number[], teamMembers: number[], representingClub: number[], representingSchool: number[]}} columns
 * @returns {JustGoRecord}
 */
function toRecord(row, sourceRowIndex, columns) {
  const cell = (index) => (row[index] ?? "").trim();
  // First non-blank answer among the candidate columns (newest form first).
  const firstAnswer = (indices) => indices.map(cell).find((v) => v.length > 0) ?? "";
  const classesRaw = firstAnswer(columns.classes);
  const classTokens = classesRaw
    ? classesRaw
        .split("|")
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [];

  return {
    firstName: cell(JUSTGO_COLUMNS.firstName),
    lastName: cell(JUSTGO_COLUMNS.lastName),
    dob: cell(JUSTGO_COLUMNS.dob),
    gender: cell(JUSTGO_COLUMNS.gender),
    country: cell(JUSTGO_COLUMNS.country),
    ticketName: cell(columns.ticketName),
    organisation: cell(columns.organisation),
    representingClub: firstAnswer(columns.representingClub),
    representingSchool: firstAnswer(columns.representingSchool),
    classTokens,
    c2PartnerName: firstAnswer(columns.c2PartnerName),
    // De-duplicated: a paddler who answered two form versions repeats them.
    teamMemberNotes: [...new Set(columns.teamMembers.map(cell).filter((v) => v.length > 0))],
    sourceRowIndex,
  };
}

/**
 * Parses a JustGo-style D/M/YYYY date. Returns null (not throw) on
 * unparseable input so callers can raise a proper aggregated error.
 * @param {string} d
 * @returns {{year: number, month: number, day: number} | null}
 */
export function parseAustralianDate(d) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((d ?? "").trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Splits a JustGo `Organisation` value into its "Name (CLxxxxx)" segments.
 * A segment with no trailing club code gets `clubId: null`.
 * @param {string} org
 * @returns {{name: string, clubId: string|null}[]}
 */
function parseOrganisationSegments(org) {
  return (org ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((segment) => {
      const match = /^(.*?)\s*\(CL(\d+)\)$/.exec(segment);
      return match ? { name: match[1], clubId: `CL${match[2]}` } : { name: segment, clubId: null };
    });
}

// Words that carry no meaning when matching a free-text club answer.
const CLUB_NAME_FILLER = new Set(["inc", "incorporated", "the", "of", "and"]);
// Words shared by most club names: an answer made only of these ("Canoe
// Club") doesn't single out a club.
const CLUB_NAME_GENERIC = new Set(["canoe", "canoeing", "kayak", "kayaking", "club", "paddle", "paddlers", "paddling", "association"]);

// Misspellings seen on entry forms, applied word by word to both sides.
const CLUB_WORD_ALIASES = new Map([
  ["wscc", "wswc"],
  ["tasmania", "tasmanian"],
]);

function clubWords(text) {
  return (text ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !CLUB_NAME_FILLER.has(w))
    .map((w) => CLUB_WORD_ALIASES.get(w) ?? w);
}

/**
 * Does one piece of a "club they are representing" answer (e.g. "WSWC",
 * "Western Sydney Whitewater club", "Illawarra") name this membership? By
 * abbreviation, by the name's initials, or by the name (or a run of 4+
 * letters of whole words from it).
 */
function answerPieceNamesClub(piece, { name, clubId }) {
  const words = clubWords(piece);
  if (words.length === 0) return false;
  const joined = words.join("");
  const nameWords = clubWords(name);
  const abbreviation = clubId ? (CLUB_BASE_ABBREVIATIONS.get(clubId) ?? "").toLowerCase() : "";
  if (abbreviation && joined === abbreviation) return true;
  if (words.length === 1 && joined === nameWords.map((w) => w[0]).join("")) return true;
  if (words.every((w) => CLUB_NAME_GENERIC.has(w))) return false;
  const phrase = words.join(" ");
  return phrase.length >= 4 && ` ${nameWords.join(" ")} `.includes(` ${phrase} `);
}

/**
 * Picks the one club a multi-club member is shown under: the membership
 * they say they're representing (FR10a), else the first listed. The answer
 * is free text, so it's split on "/", ",", ";" and "+" and each piece
 * matched against the memberships. An answer naming several of them picks
 * the first of those.
 * @param {string} org
 * @param {string} [representing]
 * @returns {{segments: {name: string, clubId: string|null}[], status: "single"|"none"|"picked"|"unmatched"|"ambiguous"}}
 */
export function selectRepresentedClubs(org, representing) {
  const segments = parseOrganisationSegments(org);
  if (segments.length <= 1) return { segments, status: "single" };
  const pieces = (representing ?? "").split(/[\/,;+]/).filter((p) => p.trim());
  if (pieces.length === 0) return { segments: [segments[0]], status: "none" };
  const matched = segments.filter((segment) => pieces.some((piece) => answerPieceNamesClub(piece, segment)));
  if (matched.length === 1) return { segments: matched, status: "picked" };
  if (matched.length === 0) return { segments: [segments[0]], status: "unmatched" };
  return { segments: [matched[0]], status: "ambiguous" };
}

/**
 * Pulls just the club IDs (e.g. "CL000229") out of a JustGo `Organisation`
 * value — used up front to work out which clubs a whole participant list
 * actually references, before any abbreviation is resolved. Only the club a
 * multi-club member is shown under counts (FR10a).
 * @param {string} org
 * @param {string} [representing]
 * @returns {string[]}
 */
export function extractClubIds(org, representing) {
  return selectRepresentedClubs(org, representing)
    .segments.map((s) => s.clubId)
    .filter(Boolean);
}

/**
 * Resolves a JustGo `Organisation` value — one or more comma-separated
 * "Name (CLxxxxx)" club memberships — into one club abbreviation (FR10),
 * using the given Club ID -> abbreviation map. A
 * segment whose club ID isn't in that map falls back to its plain name with
 * the code stripped, and is reported in `unknownClubIds` so the caller can
 * raise a warning. A multi-club member gets only the club named by
 * `representing`, else their first (FR10a); `representingStatus` says what
 * happened.
 * @param {string} org
 * @param {Map<string, string>} abbreviations
 * @param {string} [representing]
 * @returns {{club: string, unknownClubIds: string[], representingStatus: string}}
 */
export function resolveClubField(org, abbreviations, representing) {
  const unknownClubIds = [];
  const { segments, status } = selectRepresentedClubs(org, representing);

  const club = segments
    .map(({ name, clubId }) => {
      if (!clubId) return name;

      const abbreviation = abbreviations.get(clubId);
      if (abbreviation) return abbreviation;

      unknownClubIds.push(clubId);
      return name;
    })
    .join("");

  return { club, unknownClubIds, representingStatus: status };
}
