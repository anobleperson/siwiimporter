// JustGo attendee CSV adapter. Pure, DOM-free.
//
// Column positions are fixed indices rather than header-name lookups,
// because the "Simple Slalom Classes" column's header text embeds the
// event's specific offered classes (e.g. "Simple Slalom Classes K1 C1")
// and will differ per event even though its position in the export
// shouldn't. assertStableHeader() sanity-checks a handful of columns that
// should never move as cheap insurance against a JustGo export layout
// change going undetected.

import { parseCsv } from "./csv.js";

export const JUSTGO_COLUMNS = {
  firstName: 0,
  lastName: 1,
  dob: 3,
  gender: 6,
  country: 10,
  ticketName: 15,
  organisation: 35,
  classes: 44,
  // Fallback only: the C2 partner column moves between events' registration
  // forms (49 on the 2025 slalom form, 45 on the 2026 Tas State Champs
  // form), so it's located by header text first — see findC2PartnerColumn.
  c2PartnerName: 49,
};

/**
 * Index of the C2 partner column, found by header text (e.g. "...:C2
 * Partner Name" or "...:C2 Partners name - if applicable:"), falling back
 * to the fixed JUSTGO_COLUMNS.c2PartnerName position.
 * @param {string[]} header
 */
export function findC2PartnerColumn(header) {
  const index = header.findIndex((h) => /C2\s*Partner/i.test(h));
  return index >= 0 ? index : JUSTGO_COLUMNS.c2PartnerName;
}

/**
 * Indices of free-text team member columns (e.g. "...:K1 Team Members Name
 * (1) - If applicable:"). Team events aren't imported, but these are
 * surfaced in the skip warning to help build teams by hand.
 * @param {string[]} header
 */
export function findTeamMemberColumns(header) {
  return header.flatMap((h, i) => (/Team\s*Members?/i.test(h) ? [i] : []));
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
 * Like parseJustGoCsv, but also reports whether the export carries the
 * class column at all (FR20). Some events' registration forms have no
 * class question, so the export stops before column 44 — those files can
 * only be imported in people-only mode.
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
  const hasClassColumn = (header[JUSTGO_COLUMNS.classes] ?? "").trim() !== "";
  const columns = {
    c2PartnerName: findC2PartnerColumn(header),
    teamMembers: findTeamMemberColumns(header),
  };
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
 * @param {{c2PartnerName: number, teamMembers: number[]}} columns
 * @returns {JustGoRecord}
 */
function toRecord(row, sourceRowIndex, columns) {
  const cell = (index) => (row[index] ?? "").trim();
  const classesRaw = cell(JUSTGO_COLUMNS.classes);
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
    ticketName: cell(JUSTGO_COLUMNS.ticketName),
    organisation: cell(JUSTGO_COLUMNS.organisation),
    classTokens,
    c2PartnerName: cell(columns.c2PartnerName),
    teamMemberNotes: columns.teamMembers.map(cell).filter((v) => v.length > 0),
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

/**
 * Pulls just the club IDs (e.g. "CL000229") out of a JustGo `Organisation`
 * value — used up front to work out which clubs a whole participant list
 * actually references, before any abbreviation is resolved.
 * @param {string} org
 * @returns {string[]}
 */
export function extractClubIds(org) {
  return parseOrganisationSegments(org)
    .map((s) => s.clubId)
    .filter(Boolean);
}

/**
 * Resolves a JustGo `Organisation` value — one or more comma-separated
 * "Name (CLxxxxx)" club memberships — into a comma-separated list of club
 * abbreviations (FR10), using the given Club ID -> abbreviation map. A
 * segment whose club ID isn't in that map falls back to its plain name with
 * the code stripped, and is reported in `unknownClubIds` so the caller can
 * raise a warning.
 * @param {string} org
 * @param {Map<string, string>} abbreviations
 * @returns {{club: string, unknownClubIds: string[]}}
 */
export function resolveClubField(org, abbreviations) {
  const unknownClubIds = [];

  const club = parseOrganisationSegments(org)
    .map(({ name, clubId }) => {
      if (!clubId) return name;

      const abbreviation = abbreviations.get(clubId);
      if (abbreviation) return abbreviation;

      unknownClubIds.push(clubId);
      return name;
    })
    .join(",");

  return { club, unknownClubIds };
}
