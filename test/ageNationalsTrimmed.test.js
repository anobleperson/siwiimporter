// The trimmed 2027 Age Nationals export (JustGo entries merged with IGS
// school entries): TicketName and Organisation sit at columns 13 and 20 (15
// and 35 in the standard layout) and the club/school answers are headed just
// "Club Representing" / "School Representing". Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJustGoFile } from "../docs/js/justgo.js";
import { CANONICAL_CLASSES } from "../docs/js/canonicalClasses.js";
import { generateImportRows } from "../docs/js/transform.js";

const HEADER = [
  "FirstName", "LastName", "EmailAddress", "DOB", "Age", "Age on Event Start Date", "Gender",
  "ContactNumber", "Town", "PostCode", "Country", "BookingId", "BookingDate", "TicketName",
  "BookingState", "Mid", "MemberState", "LicenceName", "LicenseState", "EndDate", "Organisation",
  "Regions", "PaymentId", "PaymentDate", "PaymentMethod", "GrossAmount", "Quantity", "LineAmount",
  "RefundAmount", "PaymentState", "Emergency Contact Name", "Emergency Contact Relationship",
  "Emergency Contact Number", "Paddler Name (Form)", "Events Entered", "C2 Partner",
  "K1 Team Member 1", "K1 Team Member 2", "C1 Team Member 1", "C1 Team Member 2",
  "Club Representing", "School Representing", "SIA Compliance Check", "Waiver Option",
];

function row(values) {
  const cells = HEADER.map((h) => values[h] ?? "");
  return cells.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");
}

const csv = [
  HEADER.join(","),
  row({
    FirstName: "Jo", LastName: "Smith", DOB: "12/03/2011", Gender: "Female", Country: "Australia",
    TicketName: "2027 Age Nationals - Entry", Mid: "PA000001",
    Organisation: "Derwent Canoe Club (CL000229),Big River Canoe Club (CL000211)",
    "Events Entered": "K1", "Club Representing": "Big River",
  }),
  row({
    FirstName: "Sam", LastName: "Jones", DOB: "05/06/2012", Gender: "Male", Country: "Australia",
    TicketName: "IGS School Entry", Mid: "PA000002",
    "Events Entered": "K1", "School Representing": "IGS",
  }),
].join("\r\n");

const { records } = parseJustGoFile(csv);

test("reads TicketName and Organisation by header, not position", () => {
  assert.equal(records[0].ticketName, "2027 Age Nationals - Entry");
  assert.equal(records[0].organisation, "Derwent Canoe Club (CL000229),Big River Canoe Club (CL000211)");
  assert.equal(records[1].ticketName, "IGS School Entry");
});

test('"Club Representing" and "School Representing" are read like the long form headings', () => {
  assert.equal(records[0].representingClub, "Big River");
  assert.equal(records[1].representingSchool, "IGS");
});

test("a multi-club member gets the club they named, and a school entry gets the school code", () => {
  const { rows, errors } = generateImportRows(records, { classes: CANONICAL_CLASSES, competitionYear: 2027 });
  assert.deepEqual(errors, []);
  const club = (given) => rows.find((r) => r.givenName === given).club;
  assert.equal(club("Jo"), "BRCC");
  assert.equal(club("Sam"), "IGS");
});

test("the standard layout is still read by its usual positions", () => {
  const standard = [
    Array.from({ length: 36 }, (_, i) => ({ 0: "FirstName", 1: "LastName", 3: "DOB", 6: "Gender", 10: "Country", 15: "TicketName", 35: "Organisation" })[i] ?? `c${i}`).join(","),
    Array.from({ length: 36 }, (_, i) => ({ 0: "Jo", 1: "Smith", 3: "12/03/2011", 6: "Female", 10: "Australia", 15: "Entry", 35: "Derwent Canoe Club (CL000229)" })[i] ?? "").join(","),
  ].join("\r\n");
  const [record] = parseJustGoFile(standard).records;
  assert.equal(record.ticketName, "Entry");
  assert.equal(record.organisation, "Derwent Canoe Club (CL000229)");
});
