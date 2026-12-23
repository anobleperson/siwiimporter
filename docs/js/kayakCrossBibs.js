// FR22: Kayak Cross bracket bib ranges written into a downloaded template.
// Pure, DOM-free.
//
// When Canoe123 generates the first bracket round of a Kayak Cross class
// (Heats/X8, Quarterfinals/X4, Semifinals/XS or a straight-to-Final XF) from the Time Trial, it
// gives every qualifier a NEW bib: (that round's FirstBib - 1) + seed. It
// ignores the event's bib handling and the Missing Bibs list. So the only
// way to control those numbers is FirstBib on each class's first bracket
// round, and each class needs its own range that holds a full bracket and
// contains no missing bib.

/** Full bracket size for each first-round discipline. */
export const BRACKET_SIZE = { X8: 32, X4: 16, XS: 8, XF: 4 };

// Progression order: a class's first bracket round is the earliest of these
// it has in the schedule. A small class can go straight from the Time Trial to
// the Final (XF, 4 boats).
const ROUND_ORDER = ["X8", "X4", "XS", "XF"];

/** DCC's missing bib numbers, used to pre-fill the option. */
export const DEFAULT_MISSING_BIBS = "126, 131, 150-160";

export const DEFAULT_START_BIB = 100;

/**
 * Parses a comma-separated bib list. Accepts single numbers and ranges
 * ("150-160"); spaces are ignored.
 *
 * @param {string} text
 * @returns {{bibs: Set<number>, invalid: string[]}}
 */
export function parseBibList(text) {
  const bibs = new Set();
  const invalid = [];
  for (const raw of String(text ?? "").split(",")) {
    const token = raw.trim();
    if (token === "") continue;
    const single = token.match(/^(\d+)$/);
    const range = token.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (single) {
      bibs.add(Number(single[1]));
    } else if (range && Number(range[1]) <= Number(range[2])) {
      for (let bib = Number(range[1]); bib <= Number(range[2]); bib += 1) bibs.add(bib);
    } else {
      invalid.push(token);
    }
  }
  return { bibs, invalid };
}

/**
 * Picks each class's first bracket round and gives it a bib range.
 *
 * Ranges are allocated in schedule (RaceOrder) order. The first starts at
 * `startBib`; each later one starts at the lowest multiple of 10 above the
 * previous range's last bib. A range that would contain a missing bib moves
 * up 10 at a time until it doesn't.
 *
 * @param {{raceId: string, raceOrder: number, classId: string, disId: string}[]} races
 * @param {{startBib: number, missingBibs: Set<number>}} options
 * @returns {{raceId: string, classId: string, disId: string, size: number, firstBib: number, lastBib: number}[]}
 */
export function planBracketBibs(races, { startBib, missingBibs }) {
  const firstRoundByClass = new Map();
  for (const race of races) {
    if (!(race.disId in BRACKET_SIZE)) continue;
    const current = firstRoundByClass.get(race.classId);
    if (!current || ROUND_ORDER.indexOf(race.disId) < ROUND_ORDER.indexOf(current.disId)) {
      firstRoundByClass.set(race.classId, race);
    }
  }

  const firstRounds = [...firstRoundByClass.values()].sort((a, b) => a.raceOrder - b.raceOrder);
  const plan = [];
  let next = startBib;
  for (const race of firstRounds) {
    const size = BRACKET_SIZE[race.disId];
    while (rangeHasMissing(next, size, missingBibs)) next += 10;
    const lastBib = next + size - 1;
    plan.push({ raceId: race.raceId, classId: race.classId, disId: race.disId, size, firstBib: next, lastBib });
    next = (Math.floor(lastBib / 10) + 1) * 10;
  }
  return plan;
}

function rangeHasMissing(first, size, missingBibs) {
  for (let bib = first; bib < first + size; bib += 1) {
    if (missingBibs.has(bib)) return true;
  }
  return false;
}

const SCHEDULE_BLOCK = /<Schedule>[\s\S]*?<\/Schedule>/g;

function field(block, name) {
  const match = block.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return match ? match[1] : "";
}

/**
 * Reads the schedule rows out of a Canoe123 .tpl (XML) file.
 *
 * @param {string} tplText
 */
export function readScheduleRaces(tplText) {
  const races = [];
  for (const match of tplText.matchAll(SCHEDULE_BLOCK)) {
    races.push({
      raceId: field(match[0], "RaceId"),
      raceOrder: Number(field(match[0], "RaceOrder")) || 0,
      classId: field(match[0], "ClassId"),
      disId: field(match[0], "DisId"),
    });
  }
  return races;
}

/**
 * Sets FirstBib on each Kayak Cross class's first bracket round in a .tpl
 * file. Templates with no Kayak Cross bracket rounds come back unchanged.
 * Line endings (CRLF in Canoe123 files) are preserved.
 *
 * @param {string} tplText
 * @param {{startBib: number, missingBibs: Set<number>}} options
 * @returns {{text: string, plan: ReturnType<typeof planBracketBibs>}}
 */
export function applyBracketBibs(tplText, options) {
  const plan = planBracketBibs(readScheduleRaces(tplText), options);
  const firstBibByRace = new Map(plan.map((entry) => [entry.raceId, entry.firstBib]));
  const newline = tplText.includes("\r\n") ? "\r\n" : "\n";

  const text = tplText.replace(SCHEDULE_BLOCK, (block) => {
    const firstBib = firstBibByRace.get(field(block, "RaceId"));
    if (firstBib === undefined) return block;
    if (/<FirstBib\s*\/>|<FirstBib>[^<]*<\/FirstBib>/.test(block)) {
      return block.replace(/<FirstBib\s*\/>|<FirstBib>[^<]*<\/FirstBib>/, `<FirstBib>${firstBib}</FirstBib>`);
    }
    // FirstBib comes straight after DisId in Canoe123's schema order.
    return block.replace(/(^([ \t]*)<DisId>[^<]*<\/DisId>)/m, (line, _all, indent) =>
      `${line}${newline}${indent}<FirstBib>${firstBib}</FirstBib>`
    );
  });
  return { text, plan };
}
