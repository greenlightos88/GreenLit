/**
 * What each line of a screenplay is, line by line, so a page can be styled
 * while it is typed. Follows the same Fountain rules as `../screenplay/fountain`.
 * Also numbers scenes, breaks pages, and renders the finished page.
 */

export type LineType =
  | "title" | "scene" | "action" | "character" | "dialogue" | "paren"
  | "transition" | "centered" | "section" | "synopsis" | "note" | "break" | "blank";

const SCENE = /^(INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E)[.\s]/i;
const TRANSITION = /^[A-Z0-9 .']+TO:$/;
const CUE = /^[^\p{Ll}]+(\(.*\))?(\s*\^)?$/u;
const TITLE_KEY = /^(title|credit|authors?|source|draft date|contact|notes|copyright)\s*:/i;
const OWN_NUMBER = /\s*#([^#\s][^#]*)#\s*$/;

/** `pinned` maps a line index to the element the writer chose before the text can prove it. */
export function classify(lines: readonly string[], pinned: ReadonlyMap<number, LineType> = new Map()): LineType[] {
  const out: LineType[] = [];
  let i = 0;
  let speaking = false;
  let boneyard = false;
  if (TITLE_KEY.test(lines[0] ?? "")) {
    while (i < lines.length && lines[i]!.trim()) out[i++] = "title";
  }
  for (; i < lines.length; i++) {
    const s = lines[i]!.trim();
    const pin = pinned.get(i);
    const first = i === 0 || !lines[i - 1]!.trim() || out[i - 1] === "title";
    const next = (lines[i + 1] ?? "").trim();
    if (pin) {
      out[i] = pin;
      speaking = pin === "character" || pin === "dialogue" || pin === "paren";
      continue;
    }
    if (boneyard || s.startsWith("/*")) {
      out[i] = "note";
      boneyard = !s.endsWith("*/");
      speaking = false;
      continue;
    }
    if (!s) {
      out[i] = "blank";
      speaking = false;
      continue;
    }
    if (speaking) {
      out[i] = /^\(.*\)?$/.test(s) ? "paren" : "dialogue";
      continue;
    }
    out[i] = classifyOne(s, first, next);
    speaking = out[i] === "character";
  }
  return out;
}

function classifyOne(s: string, first: boolean, next: string): LineType {
  if (s === "===") return "break";
  if (s[0] === "#") return "section";
  if (s[0] === "=") return "synopsis";
  if (/^\[\[[\s\S]*\]\]$/.test(s)) return "note";
  if (s[0] === ">") return s.endsWith("<") ? "centered" : "transition";
  if (/^\.[^.]/.test(s) || (first && SCENE.test(s))) return "scene";
  if (s[0] === "!") return "action";
  if (first && TRANSITION.test(s)) return "transition";
  if (next && (s[0] === "@" || (first && CUE.test(s) && /\p{Lu}/u.test(s)))) return "character";
  return "action";
}

/** Text without inline notes or emphasis marks. */
export const bare = (s: string): string =>
  s.replace(/\[\[.*?\]\]/g, "").replace(/(\*{1,3}|_)(?=\S)(.+?)(?<=\S)\1/g, "$2").trim();

/** Text without the Fountain symbol that marks its element. */
export function clean(type: LineType, raw: string): string {
  const s = raw.trim();
  switch (type) {
    case "scene": return s.replace(/^\.(?!\.)/, "").replace(OWN_NUMBER, "");
    case "transition": return s.replace(/^>\s*/, "");
    case "centered": return s.replace(/^>\s*|\s*<$/g, "");
    case "section": return s.replace(/^#+\s*/, "");
    case "synopsis": return s.replace(/^=\s*/, "");
    case "character": return s.replace(/^@/, "").replace(/\s*\^$/, "");
    case "note": return s.replace(/^(\[\[|\/\*)\s*|\s*(\]\]|\*\/)$/g, "");
    case "action": return s.replace(/^!/, "");
    default: return s;
  }
}

/** The speaker's name, without extensions such as (V.O.). */
export const speaker = (cue: string): string => clean("character", cue).replace(/\s*\(.*$/, "").trim();

const WIDTH: Partial<Record<LineType, number>> = {
  action: 60, scene: 60, dialogue: 35, paren: 25, character: 38, transition: 60, centered: 60,
};
/** 9 inches of 12-point lines: the room a printed page has. */
export const PAGE_LINES = 54;

function wrappedRows(text: string, width: number): number {
  let rows = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    if (used && used + 1 + word.length > width) {
      rows++;
      used = word.length;
    } else used += (used ? 1 : 0) + word.length;
  }
  return rows;
}

interface Block { type: LineType | "page"; from: number; to: number; rows: number; dual: boolean }

/**
 * Page breaks, by the same block and spacing rules the printed page uses, so
 * the screen and the paper agree. A speech or paragraph moves to the next page
 * whole, and a scene heading goes with what follows it.
 */
function paginate(lines: readonly string[], types: readonly LineType[]) {
  const pageAt = new Array<number>(lines.length).fill(1);
  const rowsAt = new Array<number>(lines.length).fill(0);
  const breaks = new Map<number, number>();
  const blocks: Block[] = [];
  lines.forEach((line, i) => {
    const type = types[i]!;
    if (type === "break") {
      blocks.push({ type: "page", from: i, to: i, rows: 0, dual: false });
      return;
    }
    const width = WIDTH[type];
    if (!width) return;
    const rows = wrappedRows(bare(clean(type, line)), width);
    rowsAt[i] = rows;
    const last = blocks.at(-1);
    const joins = last && last.to === i - 1 &&
      ((type === "action" && last.type === "action") ||
        (last.type === "character" && (type === "dialogue" || type === "paren")));
    if (joins) {
      last.to = i;
      last.rows += rows;
    } else {
      blocks.push({ type, from: i, to: i, rows, dual: type === "character" && /\^\s*$/.test(line) });
    }
  });
  const list: Block[] = [];
  for (const block of blocks) {
    const last = list.at(-1);
    if (block.dual && last?.type === "character") {
      last.to = block.to;
      last.rows += block.rows;
    } else list.push(block);
  }
  let page = 1;
  let used = 0;
  let forced = false;
  let at = 0;
  list.forEach((block, i) => {
    if (block.type === "page") {
      forced = true;
      return;
    }
    const gap = used ? (block.type === "scene" ? 2 : 1) : 0;
    let need = gap + block.rows;
    if (block.type === "scene") {
      for (const next of list.slice(i + 1)) {
        if (next.type === "page") break;
        need += 1 + next.rows;
        if (next.type !== "scene") break;
      }
      if (need > PAGE_LINES) need = gap + block.rows + 3;
    }
    if (used && (forced || used + need > PAGE_LINES)) {
      page++;
      used = 0;
      breaks.set(block.from, page);
    }
    forced = false;
    for (; at < block.from; at++) pageAt[at] = breaks.has(block.from) ? page - 1 : page;
    if (used) rowsAt[block.from]! += gap;
    used += (used ? gap : 0) + block.rows;
    if (used > PAGE_LINES) {
      page += Math.ceil(used / PAGE_LINES) - 1;
      used = used % PAGE_LINES || PAGE_LINES;
    }
    for (; at <= block.to; at++) pageAt[at] = page;
  });
  for (; at < lines.length; at++) pageAt[at] = page;
  return { pageAt, rowsAt, breaks, pages: page };
}

export interface OutlineEntry {
  line: number;
  text: string;
  /** Scene number, or an empty string for a section. */
  number: string;
  section: boolean;
  rows: number;
  synopsis: string;
}
export interface Speaker { name: string; cues: number; words: number; firstLine: number }
export interface Survey {
  outline: OutlineEntry[];
  /** True once any heading carries its own number (`#12#`). */
  locked: boolean;
  speakers: Speaker[];
  /** Line index → the page number that starts there. */
  breaks: Map<number, number>;
  pageAt: number[];
  pages: number;
  words: number;
}

export function survey(lines: readonly string[], types: readonly LineType[] = classify(lines)): Survey {
  const { pageAt, rowsAt, breaks, pages } = paginate(lines, types);
  const outline: OutlineEntry[] = [];
  const speakers = new Map<string, Speaker>();
  let scene: OutlineEntry | undefined;
  let talking: Speaker | undefined;
  let words = 0;
  lines.forEach((raw, i) => {
    const type = types[i]!;
    if (type === "scene") {
      scene = { line: i, text: clean(type, raw).toUpperCase(), number: "", section: false, rows: 0, synopsis: "" };
      outline.push(scene);
      talking = undefined;
    } else if (type === "section") {
      outline.push({ line: i, text: clean(type, raw), number: "", section: true, rows: 0, synopsis: "" });
      scene = undefined;
    } else if (type === "synopsis" && scene && !scene.synopsis) scene.synopsis = clean(type, raw);
    else if (type === "character") {
      const name = speaker(raw);
      talking = speakers.get(name) ?? { name, cues: 0, words: 0, firstLine: i };
      talking.cues++;
      speakers.set(name, talking);
    }
    if (scene) scene.rows += rowsAt[i]!;
    if (!WIDTH[type] || type === "scene") return;
    const text = bare(clean(type, raw));
    const count = text ? text.split(/\s+/).length : 0;
    words += count;
    if (type === "dialogue" && talking) talking.words += count;
  });
  const scenes = outline.filter((s) => !s.section);
  const { locked, numbers } = numberScenes(scenes.map((s) => ownNumber(lines[s.line]!)));
  scenes.forEach((s, i) => { s.number = numbers[i]!; });
  return {
    outline, locked, breaks, pageAt, words,
    speakers: [...speakers.values()].sort((a, b) => b.cues - a.cues),
    pages: words || outline.length ? pages : 0,
  };
}

/** Length in eighths of a page, as production schedules count it. */
export function eighths(rows: number): string {
  const all = Math.max(1, Math.round((rows / PAGE_LINES) * 8));
  const whole = Math.floor(all / 8);
  return [whole || "", all % 8 ? `${all % 8}/8` : ""].filter(Boolean).join(" ");
}

const letters = (k: number): string =>
  (k > 25 ? String.fromCharCode(64 + Math.floor(k / 26)) : "") + String.fromCharCode(65 + (k % 26));

/** The number a heading carries itself, such as 12A in `INT. HALL - DAY #12A#`. */
export const ownNumber = (heading: string): string | undefined => heading.match(OWN_NUMBER)?.[1]?.trim();

/**
 * Scene numbers from the ones headings carry themselves. Once any does, numbers
 * are locked: a scene added after 12 becomes 12A and nothing else moves.
 */
export function numberScenes(own: readonly (string | undefined)[]): { locked: boolean; numbers: string[] } {
  const used = new Set(own.filter(Boolean));
  if (!used.size) return { locked: false, numbers: own.map((_, i) => String(i + 1)) };
  const first = own.find(Boolean)!;
  let last = "";
  const numbers = own.map((fixed) => {
    if (fixed) return (last = fixed);
    for (let k = 0; ; k++) {
      const number = last ? last.replace(/[A-Z]+$/, "") + letters(k) : letters(k) + first;
      if (used.has(number)) continue;
      used.add(number);
      return number;
    }
  });
  return { locked: true, numbers };
}

/** Title page fields, keyed in lower case. */
export function titlePage(lines: readonly string[], types: readonly LineType[]): Record<string, string> {
  const out: Record<string, string> = {};
  let key: string | undefined;
  for (let i = 0; types[i] === "title"; i++) {
    const m = lines[i]!.match(/^([A-Za-z ]+):\s*(.*)$/);
    if (m) {
      key = m[1]!.trim().toLowerCase().replace("authors", "author");
      out[key] = m[2]!.trim();
    } else if (key) out[key] = [out[key], lines[i]!.trim()].filter(Boolean).join("\n");
  }
  return out;
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const inline = (s: string): string =>
  escapeHtml(s.replace(/\[\[.*?\]\]/g, ""))
    .replace(/\*\*\*(?=\S)(.+?)\*\*\*/g, "<b><i>$1</i></b>")
    .replace(/\*\*(?=\S)(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\*(?=\S)(.+?)\*/g, "<i>$1</i>")
    .replace(/_(?=\S)(.+?)_/g, "<u>$1</u>");

/** The finished page as HTML, for reading and printing. Notes, sections, and synopses stay out. */
export function scriptHtml(text: string, options: { numbers?: boolean; marks?: ReadonlySet<number> } = {}): string {
  const lines = text.split("\n");
  const types = classify(lines);
  const info = survey(lines, types);
  const title = titlePage(lines, types);
  const numbers = new Map(info.outline.map((s) => [s.line, s.number]));
  const starts = (i: number) => (info.breaks.has(i) ? " pb" : "");
  const star = (from: number, to = from) => {
    for (let q = from; q <= to; q++) if (options.marks?.has(q)) return '<i class="rvm" aria-hidden="true">*</i>';
    return "";
  };
  const out: string[] = [];
  const paragraphs = (s = "") => escapeHtml(s).replace(/\n/g, "<br>");
  if (title.title) {
    const middle = [title.credit, title.author, title.source].filter(Boolean).map((s) => `<p>${paragraphs(s)}</p>`).join("");
    const right = [title["draft date"], title.copyright].filter(Boolean).join("\n");
    out.push(`<header class="tp"><div><h2>${paragraphs(title.title)}</h2>${middle}</div><footer><p>${paragraphs(title.contact)}</p><p>${paragraphs(right)}</p></footer></header>`);
  }
  for (let i = types.findIndex((t) => t !== "title"); i >= 0 && i < lines.length; i++) {
    const type = types[i]!;
    const s = clean(type, lines[i]!);
    if (type === "scene") {
      const n = escapeHtml(numbers.get(i) ?? "");
      const shown = options.numbers ? `<b class="no">${n}</b><b class="no nr" aria-hidden="true">${n}</b>` : "";
      out.push(`<h3 class="scene${starts(i)}">${star(i)}${shown}${inline(s.toUpperCase())}</h3>`);
    } else if (type === "action") {
      const from = i;
      const block = [inline(s)];
      while (types[i + 1] === "action") block.push(inline(clean("action", lines[++i]!)));
      if (block.some(Boolean)) out.push(`<p class="action${starts(from)}">${star(from, i)}${block.join("<br>")}</p>`);
    } else if (type === "transition" || type === "centered") {
      out.push(`<p class="${type}${starts(i)}">${star(i)}${inline(type === "transition" ? s.toUpperCase() : s)}</p>`);
    } else if (type === "character") {
      const from = i;
      const dual = /\^\s*$/.test(lines[i]!);
      const cue = /^\s*@/.test(lines[i]!) ? s : s.toUpperCase();
      const speech = [`<p class="cue">${star(i)}${inline(cue)}</p>`];
      while (types[i + 1] === "dialogue" || types[i + 1] === "paren") {
        i++;
        speech.push(`<p class="${types[i]}">${star(i)}${inline(lines[i]!.trim())}</p>`);
      }
      const html = `<div class="speech${starts(from)}">${speech.join("")}</div>`;
      const before = out.at(-1);
      if (dual && before?.startsWith('<div class="speech')) {
        out.pop();
        out.push(`<div class="dual${before.startsWith('<div class="speech pb"') ? " pb" : ""}">${before}${html}</div>`);
      } else out.push(html);
    }
  }
  return out.join("");
}
