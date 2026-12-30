import { parseJustGoFile, distinctTicketNames } from "./justgo.js";
import { CANONICAL_CLASSES } from "./canonicalClasses.js";
import { generateImportRows, generatePeopleOnlyRows, buildOutputTable, moveC2RowsToEnd } from "./transform.js";
import { serializeCsv } from "./csv.js";
import { triggerDownload } from "./download.js";
import { copyToClipboard } from "./clipboard.js";
import { formatClipboardRows } from "./clipboardFormat.js";
import { normalizeRowNames } from "./nameCase.js";
import { buildForerunnerRows } from "./forerunners.js";
import { allocateBibs } from "./bibAllocation.js";
import { TEMPLATES } from "./templates.js";
import { PRESETS, DEFAULT_PRESET_ID, getPreset, differingOptions, describeOptions } from "./presets.js";
import { readWorkbook, parseRankings, applyRankings } from "./rankings.js";
import { applyBracketBibs, parseBibList } from "./kayakCrossBibs.js";

const justgoInput = document.getElementById("justgo-file");
const rankingsInput = document.getElementById("rankings-file");
const rankingsOptionsEl = document.getElementById("rankings-options");
const rankingOrderInputs = document.querySelectorAll('input[name="ranking-order"]');
const rankingsSummaryEl = document.getElementById("rankings-summary");
const rankingsReportBodyEl = document.getElementById("rankings-report-body");
const yearInputs = document.querySelectorAll('input[name="race-year"]');
const normalizeNamesInput = document.getElementById("normalize-names");
const forerunnerInput = document.getElementById("forerunner");
const allocateBibsInput = document.getElementById("allocate-bibs");
const peopleOnlyInput = document.getElementById("people-only");
const splitKayakCrossInput = document.getElementById("split-kayak-cross");
const kayakCrossAgeGroupsInput = document.getElementById("kayak-cross-age-groups");
const fiveYearMastersInput = document.getElementById("five-year-masters");
const schoolInCountryInput = document.getElementById("school-in-country");
const peopleOnlyNoteEl = document.getElementById("people-only-note");
const peopleOnlySettingsEl = document.getElementById("people-only-settings");
const boatTypeInputs = document.querySelectorAll('input[name="boat-type"]');
const ticketListEl = document.getElementById("ticket-list");
const fatalEl = document.getElementById("fatal");
const errorsEl = document.getElementById("errors");
const errorsListEl = document.getElementById("errors-list");
const warningsEl = document.getElementById("warnings");
const warningsListEl = document.getElementById("warnings-list");
const previewEl = document.getElementById("preview");
const templatesListEl = document.getElementById("templates-list");
const eventPresetSelect = document.getElementById("event-preset");
const eventPresetNoteEl = document.getElementById("event-preset-note");
const eventPresetModifiedEl = document.getElementById("event-preset-modified");
const eventPresetResetBtn = document.getElementById("event-preset-reset");
const eventTemplateEl = document.getElementById("event-template");
const optionsSummaryEl = document.getElementById("options-summary");
const advancedOptionsEl = document.getElementById("advanced-options");
const missingBibsInput = document.getElementById("missing-bibs");
const missingBibsErrorEl = document.getElementById("missing-bibs-error");
const kxStartBibInput = document.getElementById("kx-start-bib");
const kxBibsErrorEl = document.getElementById("kx-bibs-error");
// Template text, fetched once, keyed by file. Kayak Cross bracket FirstBibs
// (FR22) are written into the download from the current options, so each
// list entry shows the ranges the download will get.
const templateText = new Map();
const templateRangesEl = new Map(); // file -> Set of range lines (one per place the template is listed)
const downloadBtn = document.getElementById("download-btn");
const copyBtn = document.getElementById("copy-btn");
const statusEl = document.getElementById("status");
const copyBtnDefaultLabel = copyBtn.textContent;
let copyBtnResetTimer = null;

let latestCsvText = "";
let latestClipboardText = "";

// Parsed once per file selection, so changing a radio/checkbox doesn't
// re-read the file and doesn't reset which tickets the user unticked.
let loadedFile = null;
let parsed = null; // {records, hasClassColumn}
let excludedTickets = new Set();
let loadedRankingsFile = null;
let rankings = null; // Map from parseRankings, or null when no file is loaded

const thisYear = new Date().getFullYear();
for (const input of yearInputs) {
  const label = input.closest("label")?.querySelector(".year-value");
  if (!label) continue;
  label.textContent = input.value === "next" ? String(thisYear + 1) : String(thisYear);
}

renderTemplates();

justgoInput.addEventListener("change", () => {
  parsed = null;
  loadedFile = null;
  excludedTickets = new Set();
  // Don't carry a forced-on people-only mode over to a file that has classes.
  // (Disabled means the previous file forced it on.)
  if (peopleOnlyInput.disabled) peopleOnlyInput.checked = false;
  run();
});
rankingsInput.addEventListener("change", run);
for (const input of rankingOrderInputs) input.addEventListener("change", run);
peopleOnlyInput.addEventListener("change", run);
for (const input of boatTypeInputs) {
  input.addEventListener("change", run);
}
ticketListEl.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.checked) excludedTickets.delete(input.value);
  else excludedTickets.add(input.value);
  run();
});
for (const input of yearInputs) {
  input.addEventListener("change", run);
}
normalizeNamesInput.addEventListener("change", run);
forerunnerInput.addEventListener("change", run);
allocateBibsInput.addEventListener("change", run);
missingBibsInput.addEventListener("input", () => {
  run();
  renderTemplateRanges();
});
splitKayakCrossInput.addEventListener("change", run);
kayakCrossAgeGroupsInput.addEventListener("change", run);
fiveYearMastersInput.addEventListener("change", run);
schoolInCountryInput.addEventListener("change", run);
downloadBtn.addEventListener("click", () => {
  triggerDownload(latestCsvText, "siwi-import.csv");
});
copyBtn.addEventListener("click", async () => {
  try {
    await copyToClipboard(latestClipboardText);
    showCopyFeedback("Copied!");
  } catch (err) {
    showCopyFeedback("Copy failed");
  }
});

// Signals to the file:// fallback check in index.html that this module
// script actually loaded and ran (it silently fails to load at all under
// file:// in Chrome/Edge, since they block ES module fetches from a file
// origin — see the inline script in index.html).
window.__siwiImporterReady = true;

// ---- Event presets -------------------------------------------------------
// An event type sets the option defaults and says which template to use.
// The choice lives in the page link (#event=<id>) so it can be shared, and is
// remembered for next time.
const PRESET_STORAGE_KEY = "siwi-importer-event";
const optionInputs = {
  normalizeNames: normalizeNamesInput,
  forerunner: forerunnerInput,
  allocateBibs: allocateBibsInput,
  splitKayakCross: splitKayakCrossInput,
  kayakCrossAgeGroups: kayakCrossAgeGroupsInput,
  fiveYearMasters: fiveYearMastersInput,
  schoolInCountry: schoolInCountryInput,
};

function currentOptions() {
  return Object.fromEntries(Object.entries(optionInputs).map(([key, input]) => [key, input.checked]));
}

function currentPreset() {
  return getPreset(eventPresetSelect.value);
}

function applyPreset(preset) {
  for (const [key, input] of Object.entries(optionInputs)) input.checked = Boolean(preset.options[key]);
  if (preset.year != null) {
    const wanted = preset.year === thisYear + 1 ? "next" : preset.year === thisYear ? "this" : null;
    for (const input of yearInputs) if (wanted && input.value === wanted) input.checked = true;
  }
  renderEventPreset();
}

function renderEventPreset() {
  const preset = currentPreset();
  eventPresetNoteEl.textContent = preset.description;
  const changed = differingOptions(preset.options, currentOptions()).length > 0;
  eventPresetModifiedEl.hidden = !changed;
  optionsSummaryEl.textContent = describeOptions(currentOptions());

  // This event's template; other events pick from "All Siwi templates" below.
  for (const els of templateRangesEl.values()) {
    for (const el of [...els]) if (eventTemplateEl.contains(el)) els.delete(el);
  }
  eventTemplateEl.innerHTML = "";
  const templates = TEMPLATES.filter((t) => t.file === preset.template);
  for (const template of templates) eventTemplateEl.appendChild(createTemplateItem(template));
  eventTemplateEl.closest(".event-template").hidden = templates.length === 0;
  renderTemplateRanges();
}

function selectPreset(id, { remember = true } = {}) {
  eventPresetSelect.value = getPreset(id).id;
  applyPreset(currentPreset());
  if (remember) {
    try {
      localStorage.setItem(PRESET_STORAGE_KEY, eventPresetSelect.value);
    } catch {
      // Storage can be blocked; the page link still carries the choice.
    }
    history.replaceState(null, "", `#event=${eventPresetSelect.value}`);
  }
  run();
}

function initialPresetId() {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("event");
  if (fromLink) return fromLink;
  try {
    return localStorage.getItem(PRESET_STORAGE_KEY) ?? DEFAULT_PRESET_ID;
  } catch {
    return DEFAULT_PRESET_ID;
  }
}

for (const preset of PRESETS) {
  const option = document.createElement("option");
  option.value = preset.id;
  option.textContent = preset.name;
  eventPresetSelect.appendChild(option);
}
eventPresetSelect.addEventListener("change", () => selectPreset(eventPresetSelect.value));
eventPresetResetBtn.addEventListener("click", () => selectPreset(eventPresetSelect.value));
for (const input of Object.values(optionInputs)) input.addEventListener("change", renderEventPreset);

function selectedBoatType() {
  return Array.from(boatTypeInputs).find((input) => input.checked)?.value ?? "";
}

function selectedRaceYear() {
  const checked = Array.from(yearInputs).find((input) => input.checked);
  return checked?.value === "next" ? thisYear + 1 : thisYear;
}

async function run() {
  clear();

  const justgoFile = justgoInput.files[0];
  if (!justgoFile) {
    statusEl.textContent = "Upload a JustGo attendee CSV to begin.";
    renderPeopleOnlyControls(peopleOnlyInput.checked, []);
    return;
  }

  statusEl.textContent = "Processing…";

  if (!parsed || loadedFile !== justgoFile) {
    try {
      const justgoText = await justgoFile.text();
      parsed = parseJustGoFile(justgoText);
      loadedFile = justgoFile;
    } catch (err) {
      parsed = null;
      statusEl.textContent = "";
      renderFatal(err);
      renderPeopleOnlyControls(false, []);
      return;
    }
  }

  // FR20: a file with no Classes column can only be imported people-only,
  // so the checkbox is forced on; otherwise the user may opt in.
  const peopleOnly = !parsed.hasClassColumn || peopleOnlyInput.checked;
  renderPeopleOnlyControls(peopleOnly, distinctTicketNames(parsed.records));

  let result;
  if (peopleOnly) {
    // FR21: drop records whose ticket the user unticked.
    const records = parsed.records.filter((r) => !excludedTickets.has(r.ticketName));
    result = generatePeopleOnlyRows(records, {
      classes: CANONICAL_CLASSES,
      competitionYear: selectedRaceYear(),
      boatType: selectedBoatType(),
      splitKayakCrossU15: splitKayakCrossInput.checked,
      kayakCrossAgeGroups: kayakCrossAgeGroupsInput.checked,
      fiveYearMasters: fiveYearMastersInput.checked,
      schoolInCountry: schoolInCountryInput.checked,
    });
  } else {
    const classesConfig = {
      classes: CANONICAL_CLASSES,
      competitionYear: selectedRaceYear(),
      splitKayakCrossU15: splitKayakCrossInput.checked,
      kayakCrossAgeGroups: kayakCrossAgeGroupsInput.checked,
      fiveYearMasters: fiveYearMastersInput.checked,
      schoolInCountry: schoolInCountryInput.checked,
    };
    result = generateImportRows(parsed.records, classesConfig);
  }
  const { rows, errors, warnings } = result;

  // Optional ICF rankings: read once per file, applied on every run.
  if (!rankingsInput.files[0]) {
    rankings = null;
    loadedRankingsFile = null;
  } else if (loadedRankingsFile !== rankingsInput.files[0]) {
    try {
      const file = rankingsInput.files[0];
      rankings = parseRankings(await readWorkbook(await file.arrayBuffer()));
      loadedRankingsFile = file;
      if (rankings.size === 0) throw new Error("No ranking sheets (MK1, WK1, MC1, WC1) found in that file.");
    } catch (err) {
      rankings = null;
      loadedRankingsFile = null;
      rankingsInput.value = "";
      statusEl.textContent = "";
      renderFatal(err);
      return;
    }
  }

  renderIssues(errorsEl, errorsListEl, errors);

  // Optional output features (FR17-19): Forerunner rows first (so bib
  // allocation sees them), then bib numbers, then name-casing last so it
  // doesn't affect sorting/grouping upstream of it.
  let outputRows = rows;
  if (forerunnerInput.checked) {
    outputRows = [...buildForerunnerRows(), ...outputRows];
  }
  if (allocateBibsInput.checked) {
    outputRows = allocateBibs(outputRows, { missingBibs: readMissingBibs().bibs });
  }
  // C2 crews last, after bibs are allocated, so they're easy to find.
  outputRows = moveC2RowsToEnd(outputRows);
  // Before name-casing: matching ignores case anyway.
  const rankingEnabled = rankings !== null;
  if (rankingEnabled) {
    const applied = applyRankings(outputRows, rankings, { orderMode: selectedRankingOrder() });
    outputRows = applied.rows;
    renderRankingReport(applied.report, warnings);
  } else {
    rankingsOptionsEl.hidden = true;
  }
  renderIssues(warningsEl, warningsListEl, warnings);
  if (normalizeNamesInput.checked) {
    outputRows = outputRows.map(normalizeRowNames);
  }

  const bibEnabled = allocateBibsInput.checked;
  renderPreview(outputRows, bibEnabled, rankingEnabled);

  latestCsvText = serializeCsv(buildOutputTable(outputRows, bibEnabled, rankingEnabled).map((line) => line.cells));
  latestClipboardText = formatClipboardRows(outputRows);
  downloadBtn.disabled = outputRows.length === 0;
  copyBtn.disabled = outputRows.length === 0;
  const ready = `${outputRows.length} row${outputRows.length === 1 ? "" : "s"} ready to download.`;
  statusEl.textContent =
    errors.length > 0
      ? `${ready} ${errors.length} row problem${errors.length === 1 ? "" : "s"} below — those rows are included with the problem fields filled in as best as possible; check them in Canoe123.`
      : ready;
}

function renderPeopleOnlyControls(peopleOnly, ticketNames) {
  const forced = Boolean(parsed) && !parsed.hasClassColumn;
  peopleOnlyInput.disabled = forced;
  if (forced) peopleOnlyInput.checked = true;
  peopleOnlyNoteEl.hidden = !forced;
  peopleOnlySettingsEl.hidden = !peopleOnly;

  ticketListEl.innerHTML = "";
  if (ticketNames.length === 0) {
    ticketListEl.textContent = "(no ticket names in this file)";
    return;
  }
  for (const name of ticketNames) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = name;
    input.checked = !excludedTickets.has(name);
    label.appendChild(input);
    label.appendChild(document.createTextNode(` ${name}`));
    ticketListEl.appendChild(label);
  }
}

function clear() {
  fatalEl.hidden = true;
  fatalEl.textContent = "";
  errorsEl.hidden = true;
  errorsListEl.innerHTML = "";
  warningsEl.hidden = true;
  warningsListEl.innerHTML = "";
  previewEl.innerHTML = "";
  downloadBtn.disabled = true;
  copyBtn.disabled = true;
  latestCsvText = "";
  latestClipboardText = "";
}

function showCopyFeedback(message) {
  window.clearTimeout(copyBtnResetTimer);
  copyBtn.textContent = message;
  copyBtnResetTimer = window.setTimeout(() => {
    copyBtn.textContent = copyBtnDefaultLabel;
  }, 1500);
}

function createTemplateItem(template) {
  const li = document.createElement("li");
  const a = document.createElement("a");
  a.href = template.file;
  a.setAttribute("download", "");
  a.textContent = template.name;
  a.addEventListener("click", (event) => downloadTemplate(event, template));
  li.appendChild(a);
  const desc = document.createElement("span");
  desc.className = "template-description";
  desc.textContent = ` — ${template.description}`;
  li.appendChild(desc);
  const ranges = document.createElement("div");
  ranges.className = "template-ranges";
  ranges.hidden = true;
  li.appendChild(ranges);
  if (!templateRangesEl.has(template.file)) templateRangesEl.set(template.file, new Set());
  templateRangesEl.get(template.file).add(ranges);
  return li;
}

function renderTemplates() {
  for (const template of TEMPLATES) {
    templatesListEl.appendChild(createTemplateItem(template));
  }
  for (const template of TEMPLATES) {
    fetch(template.file)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(response.statusText))))
      .then((text) => {
        templateText.set(template.file, text);
        renderTemplateRanges();
      })
      .catch(() => {
        // The plain link download still works; it just won't get the options.
      });
  }
  kxStartBibInput.addEventListener("input", renderTemplateRanges);
}

/**
 * Missing bib numbers, shared by bib allocation (FR19) and the Kayak Cross
 * bracket ranges (FR22). Unreadable entries are reported under the field;
 * allocation still skips the numbers that could be read.
 *
 * @returns {{bibs: Set<number>, invalid: string[]}}
 */
function readMissingBibs() {
  const parsedBibs = parseBibList(missingBibsInput.value);
  missingBibsErrorEl.hidden = parsedBibs.invalid.length === 0;
  missingBibsErrorEl.textContent = `Not a bib number or range: ${parsedBibs.invalid.join(", ")}.`;
  return parsedBibs;
}

/** @returns {{startBib: number, missingBibs: Set<number>} | null} null when invalid */
function readKxBibOptions() {
  const startBib = Number(kxStartBibInput.value);
  const startOk = Number.isInteger(startBib) && startBib >= 1;
  kxBibsErrorEl.hidden = startOk;
  kxBibsErrorEl.textContent = "Start new bibs at must be a whole number of 1 or more.";
  const { bibs, invalid } = readMissingBibs();
  return startOk && invalid.length === 0 ? { startBib, missingBibs: bibs } : null;
}

function renderTemplateRanges() {
  const options = readKxBibOptions();
  for (const [file, els] of templateRangesEl) {
    const text = templateText.get(file);
    const plan = text && options ? applyBracketBibs(text, options).plan : [];
    for (const el of els) {
      el.hidden = plan.length === 0;
      el.textContent = plan.map((p) => `${p.classId} ${p.disId} ${p.firstBib}–${p.lastBib}`).join(" · ");
    }
  }
}

function downloadTemplate(event, template) {
  const text = templateText.get(template.file);
  if (!text) return; // not fetched (yet): fall back to the plain link
  const options = readKxBibOptions();
  if (!options) {
    event.preventDefault();
    (kxBibsErrorEl.hidden ? missingBibsInput : kxStartBibInput).focus();
    return;
  }
  const { text: out, plan } = applyBracketBibs(text, options);
  if (plan.length === 0) return; // nothing to change: the plain link is identical
  event.preventDefault();
  triggerDownload(out, template.file.split("/").pop(), "application/octet-stream");
}

function selectedRankingOrder() {
  return Array.from(rankingOrderInputs).find((input) => input.checked)?.value ?? "Descending";
}

// Shows who was ranked and who wasn't, so a near-miss on spelling is easy to
// spot. Names the sheet couldn't settle on are also listed as warnings.
function renderRankingReport(report, warnings) {
  rankingsOptionsEl.hidden = false;
  rankingsSummaryEl.textContent =
    `${report.ranked.length} ranked by ICF, ${report.unranked.length} not ranked` +
    (report.ambiguous.length ? `, ${report.ambiguous.length} unclear` : "");
  rankingsReportBodyEl.innerHTML = "";
  const addList = (title, items) => {
    if (items.length === 0) return;
    const h = document.createElement("h3");
    h.textContent = title;
    const ul = document.createElement("ul");
    for (const text of items) {
      const li = document.createElement("li");
      li.textContent = text;
      ul.appendChild(li);
    }
    rankingsReportBodyEl.append(h, ul);
  };
  addList("Not found in the ICF rankings (numbered by age)", report.unranked.map((u) => `${u.classId} ${u.person}: ${u.ranking}`));
  addList("Found in the ICF rankings", report.ranked.map((r) => `${r.classId} ${r.person}: ${r.rank}`));
  for (const a of report.approximate) {
    warnings.push({
      severity: "warning",
      sourceRowIndex: "-",
      person: a.person,
      field: "Ranking",
      message: `${a.classId}: matched to ICF athlete "${a.matchedTo}" (rank ${a.rank}) on a shortened first name; check this is the same person.`,
    });
  }
  for (const a of report.ambiguous) {
    warnings.push({
      severity: "warning",
      sourceRowIndex: "-",
      person: a.person,
      field: "Ranking",
      message: `${a.classId}: ${a.candidates.length} ICF athletes share this name (${a.candidates.map((c) => `${c.nation} ${c.rank}`).join(", ")}); treated as not ranked.`,
    });
  }
}

function renderFatal(err) {
  fatalEl.hidden = false;
  fatalEl.textContent = err.message ?? String(err);
}

function renderIssues(panel, listContainer, issues) {
  if (issues.length === 0) return;
  panel.hidden = false;
  // Collapsed by default so they don't push the copy buttons and preview
  // down; the count is in the title.
  const title = panel.querySelector("h2");
  title.dataset.label ??= title.textContent;
  title.textContent = `${title.dataset.label} (${issues.length})`;
  const list = document.createElement("ul");
  for (const issue of issues) {
    const li = document.createElement("li");
    li.textContent = `${issue.person} (row ${issue.sourceRowIndex}), ${issue.field}: ${issue.message}`;
    list.appendChild(li);
  }
  listContainer.appendChild(list);
}

function renderPreview(rows, bibEnabled, rankingEnabled) {
  if (rows.length === 0) return;
  const table = document.createElement("table");
  const [header, ...body] = buildOutputTable(rows, bibEnabled, rankingEnabled);

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of header.cells) {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const line of body) {
    const tr = document.createElement("tr");
    if (line.isPartnerRow) {
      tr.className = "partner-row";
      tr.title = "C2 partner row: leave it in";
    }
    for (const value of line.cells) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  previewEl.appendChild(table);
}

// Last, so everything above (including the preset helpers) is defined.
selectPreset(initialPresetId(), { remember: false });
