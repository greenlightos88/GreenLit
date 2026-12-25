/** Finished pages and files, made from the same reading of the text as the editor shows. */
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { bare, classify, clean, escapeHtml, scriptHtml, survey, titlePage } from "@domain/writing/lines";
import type { LineType } from "@domain/writing/lines";
import type { DocumentKind } from "@domain/writing/scenes";
import { downloadText } from "@/export/download";

/** Raw HTML in a document is shown as text, and unsafe links are dropped. */
export function pageHtml(text: string, kind: DocumentKind, options: { numbers?: boolean; marks?: ReadonlySet<number> } = {}): string {
  if (kind === "screenplay") return scriptHtml(text, options);
  return micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] })
    .replace(/<input /g, '<input aria-label="Done" ')
    .replace(/<table>/g, '<div class="w-tablewrap"><table>').replace(/<\/table>/g, "</table></div>")
    .replace(/<a /g, '<a target="_blank" rel="noreferrer noopener" ');
}

const STYLES: Record<string, string> = { "***": "Bold+Italic", "**": "Bold", "*": "Italic", _: "Underline" };
function runs(text: string): string {
  const out: string[] = [];
  const add = (part: string, style?: string) => { if (part) out.push(`<Text${style ? ` Style="${style}"` : ""}>${escapeHtml(part)}</Text>`); };
  const source = text.replace(/\[\[.*?\]\]/g, "");
  let at = 0;
  for (const m of source.matchAll(/(\*\*\*|\*\*|\*|_)(?=\S)(.+?)(?<=\S)\1/g)) {
    add(source.slice(at, m.index));
    add(m[2]!, STYLES[m[1]!]);
    at = m.index + m[0].length;
  }
  add(source.slice(at));
  return out.join("") || "<Text></Text>";
}
const FDX: Partial<Record<LineType, string>> = {
  scene: "Scene Heading", action: "Action", character: "Character", dialogue: "Dialogue", paren: "Parenthetical", transition: "Transition", centered: "Action",
};
export function toFdx(text: string, numbered: boolean): string {
  const lines = text.split("\n");
  const types = classify(lines);
  const numbers = new Map(survey(lines, types).outline.map((o) => [o.line, o.number]));
  const paragraph = (type: string, content: string, attributes = "") => `    <Paragraph Type="${type}"${attributes}>\n      ${runs(content)}\n    </Paragraph>`;
  const body = lines.flatMap((raw, i) => {
    const type = types[i]!;
    const name = FDX[type];
    if (!name) return [];
    const content = clean(type, raw).trim();
    const upper = type === "scene" || type === "transition" || (type === "character" && !/^\s*@/.test(raw));
    const attributes = type === "scene" && numbered ? ` Number="${escapeHtml(numbers.get(i) ?? "")}"` : type === "centered" ? ' Alignment="Center"' : "";
    return [paragraph(name, upper ? content.toLocaleUpperCase() : content, attributes)];
  });
  const title = titlePage(lines, types);
  const front = ["title", "credit", "author", "source", "contact"].filter((k) => title[k]).map((k) => paragraph("Action", title[k]!, k === "contact" ? "" : ' Alignment="Center"'));
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<FinalDraft DocumentType="Script" Template="No" Version="5">\n  <Content>\n${body.join("\n")}\n  </Content>\n  <TitlePage>\n    <Content>\n${front.join("\n")}\n    </Content>\n  </TitlePage>\n</FinalDraft>\n`;
}

const INDENT: Partial<Record<LineType, number>> = { character: 22, paren: 16, dialogue: 10 };
const WIDTH: Partial<Record<LineType, number>> = { character: 38, paren: 25, dialogue: 35 };
export function toPlainText(text: string, kind: DocumentKind): string {
  if (kind === "markdown") {
    const doc = new DOMParser().parseFromString(pageHtml(text, kind), "text/html");
    for (const li of doc.querySelectorAll("li")) {
      const box = li.querySelector("input");
      li.prepend(box ? (box.hasAttribute("checked") ? "[x] " : "[ ] ") : "- ");
    }
    return `${doc.body.textContent.replace(/\n{3,}/g, "\n\n").trim()}\n`;
  }
  const lines = text.split("\n");
  const types = classify(lines);
  const wrap = (s: string, width: number) => {
    const rows = [""];
    for (const word of s.split(/\s+/)) {
      const next = `${rows.at(-1)} ${word}`.trim();
      if (next.length > width) rows.push(word);
      else rows[rows.length - 1] = next;
    }
    return rows;
  };
  return lines.flatMap((raw, i) => {
    const type = types[i]!;
    if (type === "note" || type === "section" || type === "synopsis" || type === "break") return [];
    const s = bare(clean(type, raw));
    if (type === "transition") return [s.padStart(60)];
    if (type === "centered") return [" ".repeat(Math.max(0, (60 - s.length) >> 1)) + s];
    return wrap(s, WIDTH[type] ?? 60).map((row) => " ".repeat(INDENT[type] ?? 0) + row);
  }).join("\n").replace(/\n{3,}/g, "\n\n");
}

const WEB_CSS = "body{font:17px/1.6 system-ui,sans-serif;max-width:68ch;margin:3rem auto;padding:0 1.2rem;color:#1d1d1f}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.4em .7em;text-align:left}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1em}";
export type Format = "fountain" | "fdx" | "md" | "html" | "txt";
export const FORMATS: Record<DocumentKind, { id: Format; label: string; note: string }[]> = {
  screenplay: [
    { id: "fountain", label: "Fountain", note: ".fountain" }, { id: "fdx", label: "Final Draft", note: ".fdx, not yet tested in Final Draft" }, { id: "txt", label: "Plain text", note: ".txt" },
  ],
  markdown: [{ id: "md", label: "Markdown", note: ".md" }, { id: "html", label: "Web page", note: ".html" }, { id: "txt", label: "Plain text", note: ".txt" }],
};
export function download(format: Format, title: string, text: string, kind: DocumentKind, numbered: boolean): void {
  const content = {
    fountain: () => text, md: () => text, txt: () => toPlainText(text, kind), fdx: () => toFdx(text, numbered),
    html: () => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>${WEB_CSS}</style>${pageHtml(text, kind)}</html>`,
  }[format]();
  const type = { fountain: "text/plain", md: "text/markdown", txt: "text/plain", fdx: "application/xml", html: "text/html" }[format];
  downloadText(content, `${title.replace(/[\\/:*?"<>|]/g, " ")}.${format}`, `${type};charset=utf-8`);
}

/** Prints through the browser, which can also save a PDF with every letter of every name intact. */
export function printPage(title: string, html: string, kind: DocumentKind, revision?: string): void {
  document.querySelector("#w-print")?.remove();
  const sheet = document.createElement("div");
  sheet.id = "w-print";
  const header = revision ? `<style>@page script{@top-left{content:"${revision.replace(/["\\<]/g, "")}";font:12pt "Courier Prime",Courier,monospace;padding:.5in 0 0 .75in;vertical-align:top}}</style>` : "";
  sheet.innerHTML = `${header}<article class="paper ${kind}">${html}</article>`;
  document.body.append(sheet);
  document.documentElement.classList.add("w-printing");
  const before = document.title;
  document.title = title;
  const done = () => {
    document.title = before;
    document.documentElement.classList.remove("w-printing");
    sheet.remove();
  };
  addEventListener("afterprint", done, { once: true });
  void document.fonts.load('12pt "Courier Prime"').finally(() => print());
}
export async function copyFormatted(text: string, kind: DocumentKind): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({
    "text/html": new Blob([pageHtml(text, kind)], { type: "text/html" }), "text/plain": new Blob([toPlainText(text, kind)], { type: "text/plain" }),
  })]);
}

/** What a file is, from its name and contents. Undefined when it is not text we can open. */
export async function readFile(file: File): Promise<{ title: string; kind: DocumentKind; text: string } | string> {
  if (file.size > 5_000_000) return "That file is too large to import.";
  const text = (await file.text()).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const extension = file.name.split(".").pop()!.toLowerCase();
  if (/^(fdx|pdf|docx?|rtf)$/.test(extension) || text.includes("\u0000")) return "Import works with Fountain, Markdown, and plain text.";
  const looksLikeScript = classify(text.split("\n")).filter((t) => t === "scene").length > 1;
  const kind = extension === "fountain" || extension === "spmd" || (extension === "txt" && looksLikeScript) ? "screenplay" : "markdown";
  return { title: file.name.replace(/\.[^.]+$/, ""), kind, text };
}
