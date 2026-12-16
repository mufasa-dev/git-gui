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

/**
 * Envolve as ocorrências em `<mark>` dentro de um elemento já renderizado
 * (o código com syntax highlight), mesmo quando a ocorrência atravessa vários spans.
 */
export function markMatchesInElement(root: HTMLElement, regex: RegExp, className: string): number {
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

  const ranges: [number, number][] = [];
  regex.lastIndex = 0;
  for (const found of full.matchAll(regex)) {
    if (found[0]) ranges.push([found.index ?? 0, (found.index ?? 0) + found[0].length]);
  }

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
