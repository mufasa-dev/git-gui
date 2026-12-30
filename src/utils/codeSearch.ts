import type { CodeSearchOptions } from "../services/searchService";

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Regex (global) equivalente à pesquisa, usada só para destacar as ocorrências na tela.
 * Retorna null se a expressão não for válida em JavaScript.
 */
export function buildSearchRegex(options: Pick<CodeSearchOptions, "query" | "caseSensitive" | "wholeWord" | "regex">): RegExp | null {
  if (!options.query) return null;
  let source = options.regex ? options.query : escapeRegExp(options.query);
  if (options.wholeWord) source = `(?<![\\w])(?:${source})(?![\\w])`;
  try {
    return new RegExp(source, options.caseSensitive ? "g" : "gi");
  } catch {
    return null;
  }
}

export type TextSegment = { text: string; match: boolean };

/** Divide o texto em trechos normais e trechos que batem com a pesquisa. */
export function splitMatches(text: string, regex: RegExp | null): TextSegment[] {
  if (!regex || !text) return [{ text, match: false }];
  const segments: TextSegment[] = [];
  let last = 0;
  regex.lastIndex = 0;
  for (const found of text.matchAll(regex)) {
    const start = found.index ?? 0;
    const value = found[0];
    if (!value) continue;
    if (start > last) segments.push({ text: text.slice(last, start), match: false });
    segments.push({ text: value, match: true });
    last = start + value.length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), match: false });
  return segments.length ? segments : [{ text, match: false }];
}

export function countMatches(text: string, regex: RegExp | null): number {
  if (!regex) return 1;
  let count = 0;
  regex.lastIndex = 0;
  for (const found of text.matchAll(regex)) if (found[0]) count++;
  return Math.max(1, count);
}

/** Trechos [início, fim) a envolver em `<mark>`, a partir do texto completo do elemento. */
function markInElement(root: HTMLElement, className: string, findRanges: (text: string) => [number, number][]): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  const starts: number[] = [];
  let full = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push(node);
    starts.push(full.length);
    full += node.data;
  }
  const ranges = findRanges(full);

  // De trás para frente: dividir um nó não altera as posições dos trechos anteriores.
  for (let r = ranges.length - 1; r >= 0; r--) {
    const [start, end] = ranges[r];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const nodeStart = starts[i];
      const nodeEnd = nodeStart + nodes[i].data.length;
      if (nodeEnd <= start || nodeStart >= end) continue;
      const from = Math.max(start, nodeStart) - nodeStart;
      const to = Math.min(end, nodeEnd) - nodeStart;
      const middle = nodes[i].splitText(from);
      middle.splitText(to - from);
      const mark = document.createElement("mark");
      mark.className = className;
      middle.parentNode?.replaceChild(mark, middle);
      mark.appendChild(middle);
    }
  }
  return ranges.length;
}

/** Envolve um trecho do texto do elemento em `<mark>`, sem perder as cores do código. */
export function markRangeInElement(root: HTMLElement, range: [number, number], className: string) {
  if (range[1] > range[0]) markInElement(root, className, () => [range]);
}

/**
 * Envolve as ocorrências em `<mark>` dentro de um elemento já renderizado
 * (o código com syntax highlight), mesmo quando a ocorrência atravessa vários spans.
 */
export function markMatchesInElement(root: HTMLElement, regex: RegExp, className: string): number {
  return markInElement(root, className, (text) => {
    const ranges: [number, number][] = [];
    regex.lastIndex = 0;
    for (const found of text.matchAll(regex)) {
      if (found[0]) ranges.push([found.index ?? 0, (found.index ?? 0) + found[0].length]);
    }
    return ranges;
  });
}

/**
 * Texto de substituição pronto para `String.replace`: no modo literal o `$` não é especial;
 * no modo regex valem `$1`, `$&` etc. (e `\n` / `\t` viram quebra de linha / tab, como no VS Code).
 */
export function replacementFor(replacement: string, regexMode: boolean): string {
  if (!regexMode) return replacement.replace(/\$/g, "$$$$");
  return replacement.replace(/\\(\\|n|t)/g, (_, char: string) => (char === "n" ? "\n" : char === "t" ? "\t" : "\\"));
}

/** Prévia de como um trecho encontrado fica depois da substituição. */
export function previewReplacement(matched: string, regex: RegExp | null, replacement: string, regexMode: boolean): string {
  if (!regex) return replacement;
  try {
    const single = new RegExp(regex.source, regex.flags.replace("g", ""));
    return matched.replace(single, replacementFor(replacement, regexMode));
  } catch {
    return replacement;
  }
}

/**
 * Substitui as ocorrências só nas linhas indicadas (1 = primeira linha).
 * Mantém `\r\n`/`\n` como estavam no arquivo.
 */
export function replaceInLines(
  content: string,
  lineNumbers: Iterable<number>,
  regex: RegExp,
  replacement: string,
  regexMode: boolean,
): { content: string; count: number } {
  const targets = new Set(lineNumbers);
  const lines = content.split("\n");
  const value = replacementFor(replacement, regexMode);
  let count = 0;

  for (const lineNumber of targets) {
    const index = lineNumber - 1;
    if (index < 0 || index >= lines.length) continue;
    const raw = lines[index];
    const hasCR = raw.endsWith("\r");
    const text = hasCR ? raw.slice(0, -1) : raw;
    regex.lastIndex = 0;
    const replaced = [...text.matchAll(regex)].length;
    regex.lastIndex = 0;
    // O replace nativo resolve $1, $& etc. no contexto da linha inteira.
    const next = replaced > 0 ? text.replace(regex, value) : text;
    if (replaced > 0 && next !== text) {
      lines[index] = hasCR ? `${next}\r` : next;
      count += replaced;
    }
  }

  return { content: lines.join("\n"), count };
}
