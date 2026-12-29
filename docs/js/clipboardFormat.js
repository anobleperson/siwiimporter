// Formats OutputRow[] for pasting into Canoe123's Import tab grid. Pure, DOM-free.
//
// Canoe123's paste handler enforces tab-delimited fields, CRLF row endings,
// and no quoting; columns are mapped positionally by the operator via a
// per-column dropdown after pasting — the app itself never auto-detects a
// header row. See docs/import-tab-clipboard-format.md in the Canoe123
// source tree for the full spec this was derived from.
//
// Same layout as the preview and CSV download (transform.js OUTPUT_HEADER,
// 2nd-name columns after Class, a partner row under each C2 crew), plus
// Bib\No., Ranking and Start\Order. Start\Order is always blank, Ranking
// is blank unless an ICF rankings file was loaded (rankings.js), and Bib is blank too unless the optional
// "Allocate Bibs" feature (FR19) set row.bib. The columns are kept
// regardless so positional mapping stays consistent whether or not that
// feature is on.

import { OUTPUT_HEADER, BIB_HEADER, rowToCsvArray, needsPartnerRow, partnerRowArray } from "./transform.js";

const CLIPBOARD_HEADER = [...OUTPUT_HEADER, BIB_HEADER, "Ranking", "Start\\Order"];
const CLIPBOARD_COLUMN_COUNT = CLIPBOARD_HEADER.length;

/**
 * @param {import("./transform.js").OutputRow[]} rows
 * @returns {string}
 */
export function formatClipboardRows(rows) {
  // Canoe123 doesn't recognize this as a header — it lands as grid row 1
  // like any other pasted row. It's included anyway so the operator has
  // column labels to map against on the first paste; delete that row
  // before "Save to Participants" or it'll be saved as a bogus entry.
  const lines = [clipboardRow(CLIPBOARD_HEADER)];
  for (const row of rows) {
    lines.push(clipboardRow([...rowToCsvArray(row), row.bib ?? "", row.ranking ?? ""]));
    if (needsPartnerRow(row)) lines.push(clipboardRow(partnerRowArray(row, CLIPBOARD_COLUMN_COUNT)));
  }
  return lines.join("\r\n");
}

function clipboardRow(fields) {
  const padded = fields.map(sanitizeField);
  while (padded.length < CLIPBOARD_COLUMN_COUNT) padded.push("");
  return padded.join("\t");
}

// The paste format has no quoting mechanism, so a stray tab/CR/LF in a
// field would silently split it into the wrong column.
function sanitizeField(value) {
  return String(value ?? "").replace(/[\t\r\n]+/g, " ").trim();
}
