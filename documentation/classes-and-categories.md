# Canonical classes and categories

The app validates every JustGo class selection against a fixed, built-in list
of classes/categories — no per-event Siwi project file is uploaded or
consulted. This list was originally captured from
`examples/CategoryExplorationEmpty.xml`, an empty Siwi project template
enumerating every standard class this Canoe123 installation supports.

The list is checked into the app as
[`docs/js/canonicalClasses.js`](../docs/js/canonicalClasses.js) — see the
regeneration command at the bottom of this file if the underlying class
scheme ever changes and needs re-capturing from an updated template.

## Classes with age categories

`MK1`, `WK1`, `MC1`, `WC1` each define the same 10 age brackets. The bracket
is chosen by `competition year − birth year` (not exact chronological age —
see [`specification.md`](specification.md#41-age-is-by-calendar-year-not-exact-age)
for why), and the ranges cover the calendar age a
paddler turns *during* the competition year:

| CatId suffix | Age range | Example (MK1) |
|---|---|---|
| `U10` | 1–10 | `MK1U10` |
| `U12` | 11–12 | `MK1U12` |
| `U14` | 13–14 | `MK1U14` |
| `U16` | 15–16 | `MK1U16` |
| `U18` | 17–18 | `MK1U18` |
| `U23` | 19–23 | `MK1U23` |
| `OPN` (Open) | 24–34 | `MK1OPN` |
| `MAS` (Masters) | 35–44 | `MK1MAS` |
| `VET` (Veteran) | 45–54 | `MK1VET` |
| `VINT` (Vintage) | 55–100 | `MK1VINT` |

Swap the `MK1` prefix for `WK1`, `MC1`, or `WC1` for the other three classes
— same 10 brackets, same age ranges, just a different `CatId` prefix.

### 2027 Age Nationals: 5-year masters blocks

The 2027 Age Nationals template (`docs/templates/2027AgeNationals.tpl`) does not
use `MAS` / `VET` / `VINT`. Following the PA National Competition Guidelines
(age groups taken at 31 December, masters in 5-year blocks), ages 35 and over
are split into age-only categories, for every slalom class (K1, C1, C2 and the
team classes):

| CatId suffix | Age range | Example (MK1) |
|---|---|---|
| `M35` | 35–39 | `MK1M35` |
| `M40` – `M75` | 40–44 … 75–79 | `MK1M40` … `MK1M75` |
| `M80` | 80–100 (80+) | `MK1M80` |

`U10`–`U18`, `U23` and `OPN` are unchanged. Blocks are merged in the schedule
(RaceClasses), never beyond ten years for 35–64; 65+ may not be amalgamated.
The importer produces these ids only when "Use 5-year masters age groups" is
ticked (on in the 2027 Age Nationals preset); other templates keep `MAS`/`VET`/`VINT`.

| ClassId | Class | Long title |
|---|---|---|
| `MK1` | Men's K1 | Men's Kayak |
| `WK1` | Women's K1 | Women's Kayak |
| `MC1` | Men's C1 | Men's Canoe |
| `WC1` | Women's C1 | Women's Canoe |

## Classes with no age categories

These classes have no `<Categories>` defined in the canonical project at
all — paddlers assigned to them get a **blank Category** (not an error; see
`docs/js/transform.js`'s handling of `classDef.categories.length === 0`).

| ClassId | Class | Long title |
|---|---|---|
| `MC2` | Men's C2 | Men's Canoe Double |
| `WC2` | Women's C2 | Women's Canoe Double |
| `XC2` | Mixed C2 | Mixed Canoe Double |
| `MX1` | Men's Kayak Cross | Men's Kayak Cross |
| `WX1` | Women's Kayak Cross | Women's Kayak Cross |
| `MWC` | Men's Wildwater | Men's Wildwater |
| `WWC` | Women's Wildwater | Women's Wildwater |
| `MK1x3` | Men's K1 Team | Men's Kayak Team |
| `WK1x3` | Women's K1 Team | Women's Kayak Team |
| `MC1x3` | Men's C1 Team | Men's Canoe Team |
| `WC1x3` | Women's C1 Team | Women's Canoe Team |
| `XC2x3` | Mixed C2 Team | Mixed Canoe Double Team |
| `FR` | Forerunners | Forerunners |
| `NA` | Not entered/assigned | Not entered or not assigned |

**Hand-added classes:** `MC2`, `WC2`, `MWC` and `WWC` aren't in
`CategoryExplorationEmpty.xml`; they were added to `canonicalClasses.js` by
hand to match `docs/templates/*.tpl`. Same-gender C2 crews get `MC2`/`WC2`,
mixed crews `XC2`. JustGo's "Wildwater Event" maps to `MWC`/`WWC` and
"Kayak Cross" to `MX1`/`WX1` (see `EVENT_TOKEN_ALIASES` in `transform.js`).
Re-add them if you regenerate the file as below.

## Regenerating `canonicalClasses.js`

The app itself no longer parses Siwi project XML (see
[`specification.md`](specification.md#42-why-no-siwi-project-upload)), so
this is a one-off dev script, not app code. If
`examples/CategoryExplorationEmpty.xml` (or an updated equivalent template)
changes, regenerate the data module from it with a throwaway parse (run from
the repo root, after `npm install --no-save @xmldom/xmldom`):

```js
node -e '
import("@xmldom/xmldom").then(async ({ DOMParser }) => {
  const fs = await import("node:fs");
  const NS = "http://siwidata.com/Canoe123/Data.xsd";
  const text = fs.readFileSync("examples/CategoryExplorationEmpty.xml", "utf8");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const root = doc.documentElement;

  const directChildren = (el, name) =>
    Array.from(el.childNodes).filter(
      (n) => n.nodeType === 1 && n.localName === name && (n.namespaceURI === NS || n.namespaceURI == null)
    );
  const directChild = (el, name) => directChildren(el, name)[0] ?? null;
  const textOf = (el) => (el ? (el.textContent ?? "").trim() : "");

  const classes = new Map();
  for (const classEl of directChildren(root, "Classes")) {
    const classId = textOf(directChild(classEl, "ClassId"));
    if (!classId) continue;
    const categories = directChildren(classEl, "Categories").map((catEl) => ({
      catId: textOf(directChild(catEl, "CatId")),
      firstYear: Number(textOf(directChild(catEl, "FirstYear"))),
      lastYear: Number(textOf(directChild(catEl, "LastYear"))),
    }));
    classes.set(classId, { classId, categories });
  }

  const lines = [
    "// Canonical Canoe123 class/category reference data.",
    "//",
    "// Generated from examples/CategoryExplorationEmpty.xml (an empty Siwi",
    "// project template enumerating every standard class this installation",
    "// supports, independent of any specific event). See",
    "// documentation/classes-and-categories.md for the human-readable list and",
    "// how this file was produced.",
    "//",
    "// This is the sole source of classes/categories for the importer — no",
    "// per-event Siwi project file is uploaded or consulted.",
    "",
    "/** @type {[string, {classId: string, categories: {catId: string, firstYear: number, lastYear: number}[]}][]} */",
    "const ENTRIES = [",
    ...[...classes].map(([id, def]) => {
      const cats = def.categories.map(c => `{ catId: ${JSON.stringify(c.catId)}, firstYear: ${c.firstYear}, lastYear: ${c.lastYear} }`).join(", ");
      return `  [${JSON.stringify(id)}, { classId: ${JSON.stringify(id)}, categories: [${cats}] }],`;
    }),
    "];",
    "",
    "export const CANONICAL_CLASSES = new Map(ENTRIES);",
    "",
  ];
  fs.writeFileSync("docs/js/canonicalClasses.js", lines.join("\n"));
  console.log("written docs/js/canonicalClasses.js");
});
'
```

Then run `npm uninstall @xmldom/xmldom` (it's not a runtime or test
dependency) and `npm test` — `test/canonicalClasses.test.js` checks the
generated file's shape (18 classes: the 4 with 10 categories each, the 14
with none).
