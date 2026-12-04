export type FindOptions = {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type FindMatch = { start: number; end: number };

export type FindResult = {
  matches: FindMatch[];
  /** Mensagem do erro quando a expressão regular é inválida. */
  error: string | null;
  /** A busca parou no limite de resultados. */
  limited: boolean;
};

export const MAX_FIND_MATCHES = 10_000;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Monta a expressão de busca (sempre com a flag `g`). */
export function buildFindRegExp(query: string, options: FindOptions): RegExp {
  let source = options.regex ? query : escapeRegExp(query);
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  // `m`: ^ e $ valem por linha, como no VS Code. `u`: \p{L} e emojis.
  return new RegExp(source, `gmu${options.caseSensitive ? "" : "i"}`);
}

export function findMatches(text: string, query: string, options: FindOptions): FindResult {
  if (!query) return { matches: [], error: null, limited: false };

  let regexp: RegExp;
  try {
    regexp = buildFindRegExp(query, options);
  } catch (error) {
    return { matches: [], error: error instanceof Error ? error.message : String(error), limited: false };
  }

  const matches: FindMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = regexp.exec(text)) !== null) {
    if (match[0].length === 0) {
      // Padrões que casam vazio (ex.: `^`) não viram resultado; avança para não travar.
      regexp.lastIndex += 1;
      continue;
    }
    matches.push({ start: match.index, end: match.index + match[0].length });
    if (matches.length >= MAX_FIND_MATCHES) return { matches, error: null, limited: true };
  }
  return { matches, error: null, limited: false };
}

/**
 * Texto que substitui um resultado. Em modo regex, `$1`, `$&` etc. funcionam
 * como no VS Code; fora dele, o texto é usado literalmente.
 */
export function replacementFor(text: string, match: FindMatch, query: string, replacement: string, options: FindOptions): string {
  if (!options.regex) return replacement;
  const regexp = buildFindRegExp(query, options);
  const sticky = new RegExp(regexp.source, regexp.flags.replace("g", "") + "y");
  const tail = text.slice(match.start);
  const replacedTail = tail.replace(sticky, replacement);
  // O que mudou é só o começo de `tail`; o resto do texto continua igual.
  return replacedTail.slice(0, replacedTail.length - (tail.length - (match.end - match.start)));
}

/** Substitui todos os resultados de uma vez. */
export function replaceAll(text: string, query: string, replacement: string, options: FindOptions): string {
  const regexp = buildFindRegExp(query, options);
  if (options.regex) return text.replace(regexp, replacement);
  return text.replace(regexp, () => replacement);
}

/** Linha (base 0) e coluna de um deslocamento no texto. */
export function positionOf(text: string, offset: number): { line: number; column: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: offset - lineStart };
}
