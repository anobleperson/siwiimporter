// Event presets: the option defaults and the Siwi template that go with each
// kind of event, so someone importing for (say) the Age Nationals picks the
// event once instead of knowing which boxes to tick. Pure, DOM-free.

/** Every option a preset can set, with the default used for a plain event. */
export const BASE_OPTIONS = Object.freeze({
  normalizeNames: true,
  forerunner: true,
  allocateBibs: true,
  splitKayakCross: false,
  kayakCrossAgeGroups: false,
  fiveYearMasters: false,
  schoolInCountry: false,
});

/** Plain-language names for the options, for the summary line. */
export const OPTION_LABELS = Object.freeze({
  normalizeNames: "normalized names",
  forerunner: "forerunners",
  allocateBibs: "bibs",
  splitKayakCross: "Kayak Cross U15/Open split",
  kayakCrossAgeGroups: "Kayak Cross age groups",
  fiveYearMasters: "5-year masters age groups",
  schoolInCountry: "school in Ctry.",
});

/**
 * @typedef {Object} Preset
 * @property {string} id           Stable id, used in the page link (#event=<id>)
 * @property {string} name
 * @property {string} description  One line shown under the selector
 * @property {string | null} template  Template file (see templates.js) to point people at
 * @property {number} [year]       Race year to select, when it is this year or next
 * @property {typeof BASE_OPTIONS} options
 */

/** @type {Preset[]} */
export const PRESETS = [
  {
    id: "other",
    name: "Other event (set options yourself)",
    description: "Standard options. Change anything you need under Options.",
    template: null,
    options: { ...BASE_OPTIONS },
  },
  {
    id: "age-nationals-2027",
    name: "2027 Age Nationals",
    description:
      "Schools go in Ctry. with the club kept in Club, Kayak Cross entries are put into their age-group classes, masters go in 5-year age blocks, and bibs are not allocated.",
    template: "templates/2027AgeNationals.tpl",
    year: 2027,
    options: { ...BASE_OPTIONS, allocateBibs: false, schoolInCountry: true, kayakCrossAgeGroups: true, fiveYearMasters: true },
  },
  {
    id: "open-nationals-2027",
    name: "2027 Open Nationals",
    description: "Standard options with the Open Nationals template.",
    template: "templates/2027OpenNationals.tpl",
    year: 2027,
    options: { ...BASE_OPTIONS },
  },
  {
    id: "tas-open",
    name: "Tasmanian Open State Championships",
    description: "Kayak Cross entries are split into U15 and Open classes.",
    template: "templates/TasmanianOpenStateChampionships.tpl",
    options: { ...BASE_OPTIONS, splitKayakCross: true },
  },
  {
    id: "tas-aged",
    name: "Tasmania Aged Competition",
    description: "Standard options with the Tasmania Aged template.",
    template: "templates/TasmaniaAgedCompetition.tpl",
    options: { ...BASE_OPTIONS },
  },
  {
    id: "simple-slalom",
    name: "Simple Slalom Competition (club day)",
    description: "Standard options with the Simple Slalom template.",
    template: "templates/SimpleSlalomCompetition.tpl",
    options: { ...BASE_OPTIONS },
  },
  {
    id: "kayak-cross",
    name: "Kayak Cross only",
    description: "Standard options with the Kayak Cross template.",
    template: "templates/KayakCross3.tpl",
    options: { ...BASE_OPTIONS },
  },
];

export const DEFAULT_PRESET_ID = "age-nationals-2027";

/**
 * @param {string | null | undefined} id
 * @returns {Preset} the preset with that id, or the default one for an unknown id
 */
export function getPreset(id) {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID);
}

/**
 * Option keys whose value differs between two option sets.
 *
 * @param {typeof BASE_OPTIONS} a
 * @param {typeof BASE_OPTIONS} b
 * @returns {string[]}
 */
export function differingOptions(a, b) {
  return Object.keys(BASE_OPTIONS).filter((key) => Boolean(a[key]) !== Boolean(b[key]));
}

/**
 * "normalized names, forerunners, bibs" — the options that are on.
 *
 * @param {typeof BASE_OPTIONS} options
 */
export function describeOptions(options) {
  const on = Object.keys(BASE_OPTIONS)
    .filter((key) => options[key])
    .map((key) => OPTION_LABELS[key]);
  return on.length > 0 ? on.join(", ") : "none";
}
