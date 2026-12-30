export type FuzzyMatch = { score: number; positions: number[] };

/** Minúsculas e sem acento, com o mesmo tamanho do original (as posições continuam valendo). */
export function foldText(text: string): string {
  let result = "";
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    result += code < 128 ? text[index].toLowerCase() : text[index].normalize("NFD")[0].toLowerCase()[0];
  }
  return result;
}

const isBoundary = (text: string, original: string, index: number) => {
  if (index === 0 || /[\s/\\._\-:()]/.test(text[index - 1])) return true;
  // camelCase: "FilesList" começa outra palavra no "L".
  return original[index] !== text[index] && original[index - 1] === text[index - 1];
};

function matchToken(token: string, text: string, original: string, nameStart: number): FuzzyMatch | null {
  // Trecho contínuo: prefere o começo de uma palavra e o nome do arquivo.
  let best = -1;
  let bestScore = 0;
  for (let index = text.indexOf(token); index !== -1; index = text.indexOf(token, index + 1)) {
    const score = 100 + (isBoundary(text, original, index) ? 40 : 0) + (index >= nameStart ? 60 : 0)
      + (index === nameStart ? 30 : 0);
    if (score > bestScore) [best, bestScore] = [index, score];
  }
  if (best !== -1) return { score: bestScore, positions: Array.from(token, (_, offset) => best + offset) };
  if (token.length < 2) return null;

  // Letras salteadas ("fvc" → FileViewerContainer), primeiro só no nome.
  for (const start of nameStart > 0 ? [nameStart, 0] : [0]) {
    const positions: number[] = [];
    let score = start === nameStart ? 40 : 10;
    let from = start;
    for (const char of token) {
      // Prefere a próxima ocorrência em começo de palavra; senão, a primeira.
      let index = text.indexOf(char, from);
      if (index === -1) break;
      if (index !== from || positions.length === 0) {
        for (let next = index; next !== -1; next = text.indexOf(char, next + 1)) {
          if (isBoundary(text, original, next)) {
            index = next;
            break;
          }
        }
      }
      if (isBoundary(text, original, index)) score += 8;
      else if (index === from) score += 5;
      else score -= 6;
      positions.push(index);
      from = index + 1;
    }
    // Letras espalhadas demais não parecem o que a pessoa digitou.
    if (positions.length === token.length && score > 0) return { score, positions };
  }
  return null;
}

/**
 * Busca aproximada. Todas as palavras de `query` precisam aparecer, em qualquer ordem.
 * `nameStart`: onde começa a parte mais importante do texto (o nome do arquivo num caminho).
 */
export function fuzzyMatch(query: string, folded: string, original: string, nameStart = 0): FuzzyMatch | null {
  const tokens = foldText(query).split(/\s+/).filter(Boolean);
  let score = 0;
  const positions = new Set<number>();
  for (const token of tokens) {
    const match = matchToken(token, folded, original, nameStart);
    if (!match) return null;
    score += match.score;
    match.positions.forEach((position) => positions.add(position));
  }
  return {
    score: score / Math.max(1, tokens.length) - Math.min(20, original.length * 0.1),
    positions: [...positions].sort((a, b) => a - b),
  };
}
