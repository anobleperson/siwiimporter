// School codes (FR10b). When a paddler names the school they're representing
// and it's listed here, its code goes in the Club output field instead of
// their club. `documentation/school-codes.md` is the human-readable mirror of
// this data — keep the two in sync when editing.
//
// Each entry is [code, ...names]. The extra names are other ways the school
// has been typed on entry forms.
const SCHOOL_DIRECTORY = [
  ["AC", "Aquinas College"],
  ["APS", "Alstonville Public School"],
  ["BBHS", "Byron Bay High School"],
  ["BHC", "Bob Hawke College"],
  ["BHS", "Blaxland High School"],
  ["CAS", "St Columba Anglican School"],
  ["CCC", "St Columba's Catholic College", "St Columba's Catholic College Springwood"],
  ["CCPS", "Corpus Christi Catholic Primary School"],
  ["CCS", "Calvin Christian School"],
  ["CHS", "Colo High School"],
  ["CMC", "Catherine McAuley College"],
  ["GHS", "Grafton High School"],
  ["GRSS", "Glenaeon Rudolf Steiner School"],
  ["HC", "Hobart College"],
  ["HS", "The Hutchins School", "Hutchins"],
  ["HSS", "Home School", "Homeschool"],
  ["IGGS", "Ivanhoe Girls Grammar School"],
  ["IGS", "Ivanhoe Grammar School"],
  ["KS", "Koonung Secondary", "Koonung Secondary College"],
  ["KSPS", "Kingswood South Primary School"],
  ["LCC", "Lakes Christian College"],
  ["LCGS", "Launceston Church Grammar School"],
  ["LHPS", "Lennox Head Primary School", "Lennox Head Public School"],
  ["MC", "Mazenod College"],
  ["MGC", "Montgrove College"],
  ["MHS", "Mudgee High School"],
  ["MLC", "MLC Melbourne"],
  ["OK12", "Online K12"],
  ["PCC", "Penola Catholic College Emu Plains", "Penola Catholic College"],
  ["PHHS", "Pennant Hills High School"],
  ["PVCC", "Providence Christian College"],
  ["SGCC", "St Gregorys College Campbelltown", "St Gregory's College"],
  ["SHPS", "South Hobart Primary School", "South Hobart"],
  ["SMC", "St Marys College"],
  ["SMSS", "Sophie Mundi Steiner School", "Sophia Mundi Steiner School"],
  ["SPS", "St Patricks School"],
  ["TFS", "The Friends School"],
  ["TGS", "Trinity Grammar School Kew"],
  ["THS", "Taroona High School"],
  ["TSS", "Tarremah Steiner School", "Tarramah Steiner School"],
  ["WC", "Wollemi College"],
  ["WHS", "Woolgoolga High School"],
];

// Answers that mean "no school".
const NO_SCHOOL = new Set(["", "na", "n a", "no", "none", "nil", "not applicable"]);

// Case, punctuation, apostrophes and "the" don't matter when matching.
function normalize(text) {
  return (text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && w !== "the")
    .join(" ");
}

const CODE_BY_NAME = new Map(
  SCHOOL_DIRECTORY.flatMap(([code, ...names]) => [code, ...names].map((n) => [normalize(n), code]))
);

/**
 * Looks up a free-text "school they are representing" answer (a code or a
 * school name). Only a whole-answer match counts.
 * @param {string} [answer]
 * @returns {{code: string, status: "none"|"matched"|"unknown"}}
 */
export function resolveSchoolCode(answer) {
  const key = normalize(answer);
  if (NO_SCHOOL.has(key)) return { code: "", status: "none" };
  const code = CODE_BY_NAME.get(key);
  return code ? { code, status: "matched" } : { code: "", status: "unknown" };
}
