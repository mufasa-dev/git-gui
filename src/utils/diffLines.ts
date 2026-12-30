export type DiffLine = {
  type: "add" | "del" | "ctx" | "hunk";
  oldLine?: number;
  newLine?: number;
  content: string;
  hunkIndex?: number;
  /** Trecho [início, fim) que mudou em relação à linha correspondente do outro lado. */
  changed?: [number, number];
};

/** Linha do modo lado a lado: antes à esquerda, depois à direita. */
export type SplitRow = { hunk?: DiffLine; left?: DiffLine; right?: DiffLine };

export function parseDiff(diff: string): DiffLine[] {
  if (!diff) return [];
  const lines = diff.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();

  const result: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  let hunkIndex = -1;
  // Arquivo novo vem com cabeçalho, mas sem "@@": o conteúdo começa depois do "+++".
  let inBody = !/^(diff |--- )/.test(lines[0]);

  for (const line of lines) {
    if (line.startsWith("@@")) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        oldLine = parseInt(match[1], 10);
        newLine = parseInt(match[2], 10);
      }
      inBody = true;
      hunkIndex++;
      result.push({ type: "hunk", content: line, hunkIndex });
      continue;
    }
    // Vários arquivos no mesmo diff (stash): volta a pular cabeçalho.
    if (line.startsWith("diff --git ")) {
      inBody = false;
      oldLine = 1;
      newLine = 1;
      continue;
    }
    if (!inBody) {
      if (line.startsWith("+++ ")) inBody = true;
      continue;
    }
    // "\ No newline at end of file"
    if (line.startsWith("\\")) continue;

    const content = line.slice(1);
    if (line.startsWith("+")) result.push({ type: "add", newLine: newLine++, content, hunkIndex });
    else if (line.startsWith("-")) result.push({ type: "del", oldLine: oldLine++, content, hunkIndex });
    else result.push({ type: "ctx", oldLine: oldLine++, newLine: newLine++, content, hunkIndex });
  }
  return result;
}

/** Percorre o diff separando cada bloco de mudança (removidas seguidas de adicionadas). */
function forEachBlock(
  lines: DiffLine[],
  onBlock: (removed: DiffLine[], added: DiffLine[]) => void,
  onOther: (line: DiffLine) => void,
) {
  let index = 0;
  while (index < lines.length) {
    if (lines[index].type !== "add" && lines[index].type !== "del") {
      onOther(lines[index++]);
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (lines[index]?.type === "del") removed.push(lines[index++]);
    while (lines[index]?.type === "add") added.push(lines[index++]);
    onBlock(removed, added);
  }
}

/** Acima disso a comparação exata ficaria lenta; usa uma aproximação. */
const MAX_LCS_CELLS = 1_000_000;

/** Pares [i, j] de textos iguais, na mesma ordem dos dois lados. */
function matchEqual(a: string[], b: string[]): [number, number][] {
  const pairs: [number, number][] = [];
  if (a.length * b.length > MAX_LCS_CELLS) {
    let from = 0;
    a.forEach((text, i) => {
      const j = b.indexOf(text, from);
      if (j === -1 || j - from > 200) return;
      pairs.push([i, j]);
      from = j + 1;
    });
    return pairs;
  }
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/**
 * Trata como iguais as linhas que só diferem em espaços (como `git diff -w`) e esconde os
 * trechos em que não sobrou mudança. `incompleteHunk`: trecho cortado, que nunca é escondido.
 */
export function ignoreWhitespaceChanges(
  lines: DiffLine[],
  incompleteHunk?: number,
): { lines: DiffLine[]; hiddenHunks: number } {
  const merged: DiffLine[] = [];
  forEachBlock(lines, (removed, added) => {
    const pairs = matchEqual(removed.map((line) => withoutSpaces(line.content)), added.map((line) => withoutSpaces(line.content)));
    let i = 0;
    let j = 0;
    for (const [nextI, nextJ] of [...pairs, [removed.length, added.length]]) {
      while (i < nextI) merged.push(removed[i++]);
      while (j < nextJ) merged.push(added[j++]);
      if (i < removed.length && j < added.length) {
        merged.push({ ...added[j], type: "ctx", oldLine: removed[i].oldLine });
      }
      i++;
      j++;
    }
  }, (line) => merged.push(line));

  const changedHunks = new Set(merged.filter((line) => line.type === "add" || line.type === "del").map((line) => line.hunkIndex));
  const isVisible = (line: DiffLine) =>
    line.hunkIndex === undefined || line.hunkIndex < 0 || line.hunkIndex === incompleteHunk || changedHunks.has(line.hunkIndex);
  return {
    lines: merged.filter(isVisible),
    hiddenHunks: merged.filter((line) => line.type === "hunk" && !isVisible(line)).length,
  };
}

const MAX_INTRALINE = 2000;
const isWord = (char: string | undefined) => !!char && /[\p{L}\p{N}_]/u.test(char);

/** Trecho que mudou entre duas linhas, ou null se elas são diferentes demais para comparar. */
function changedRange(before: string, after: string): { before: [number, number]; after: [number, number] } | null {
  if (before === after || before.length > MAX_INTRALINE || after.length > MAX_INTRALINE) return null;
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;

  // A indentação em comum não conta: quase toda linha teria algo parecido.
  const indent = /^\s*/.exec(before.slice(0, start))![0].length;
  const longest = Math.max(before.trim().length, after.trim().length);
  if (start - indent + end < longest * 0.3) return null;

  // Não corta uma palavra no meio ("getUser" → "getUsers" grifa a palavra inteira).
  while (start > 0 && isWord(before[start - 1]) && (isWord(before[start]) || isWord(after[start]))) start--;
  while (end > 0 && isWord(before[before.length - end]) && (isWord(before[before.length - end - 1]) || isWord(after[after.length - end - 1]))) end--;
  return { before: [start, Math.max(start, before.length - end)], after: [start, Math.max(start, after.length - end)] };
}

/** Palavras da linha, ou os símbolos quando ela não tem nenhuma ("});"). */
const tokensOf = (text: string) => text.match(/[\p{L}\p{N}_]+/gu) ?? text.match(/\S/g) ?? [];

/** 0 = nada em comum, 1 = mesmas palavras. */
function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const token of a) counts.set(token, (counts.get(token) ?? 0) + 1);
  let common = 0;
  for (const token of b) {
    const left = counts.get(token) ?? 0;
    if (left === 0) continue;
    common++;
    counts.set(token, left - 1);
  }
  return (2 * common) / (a.length + b.length);
}

const MIN_SIMILARITY = 0.4;
const MAX_PAIR_CELLS = 20_000;

/**
 * Casa cada linha removida com a adicionada mais parecida, sem trocar a ordem. O que sobra
 * entre dois pares fica lado a lado na ordem em que aparece.
 */
function pairLines(removed: DiffLine[], added: DiffLine[]): [DiffLine | undefined, DiffLine | undefined][] {
  const anchors: [number, number][] = [];
  if (removed.length * added.length <= MAX_PAIR_CELLS) {
    const before = removed.map((line) => tokensOf(line.content));
    const after = added.map((line) => tokensOf(line.content));
    const width = added.length + 1;
    const best = new Float64Array((removed.length + 1) * width);
    const scores = new Float64Array(removed.length * added.length);
    for (let i = removed.length - 1; i >= 0; i--) {
      for (let j = added.length - 1; j >= 0; j--) {
        const score = similarity(before[i], after[j]);
        scores[i * added.length + j] = score;
        best[i * width + j] = Math.max(
          best[(i + 1) * width + j],
          best[i * width + j + 1],
          score >= MIN_SIMILARITY ? score + best[(i + 1) * width + j + 1] : 0,
        );
      }
    }
    for (let i = 0, j = 0; i < removed.length && j < added.length;) {
      const score = scores[i * added.length + j];
      if (score >= MIN_SIMILARITY && best[i * width + j] === score + best[(i + 1) * width + j + 1]) anchors.push([i++, j++]);
      else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
      else j++;
    }
  }

  const pairs: [DiffLine | undefined, DiffLine | undefined][] = [];
  let i = 0;
  let j = 0;
  for (const [nextI, nextJ] of [...anchors, [removed.length, added.length]]) {
    while (i < nextI || j < nextJ) {
      pairs.push([i < nextI ? removed[i++] : undefined, j < nextJ ? added[j++] : undefined]);
    }
    if (i < removed.length && j < added.length) pairs.push([removed[i++], added[j++]]);
  }
  return pairs;
}

/** Marca, em cada par de linhas removida/adicionada, o trecho que mudou. */
export function markIntralineChanges(lines: DiffLine[]): DiffLine[] {
  const result: DiffLine[] = [];
  forEachBlock(lines, (removed, added) => {
    const before: DiffLine[] = [];
    const after: DiffLine[] = [];
    for (const [old, current] of pairLines(removed, added)) {
      const range = old && current ? changedRange(old.content, current.content) : null;
      if (old) before.push(range ? { ...old, changed: range.before } : old);
      if (current) after.push(range ? { ...current, changed: range.after } : current);
    }
    result.push(...before, ...after);
  }, (line) => result.push(line));
  return result;
}

export function buildSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  forEachBlock(lines, (removed, added) => {
    for (const [left, right] of pairLines(removed, added)) rows.push({ left, right });
  }, (line) => rows.push(line.type === "hunk" ? { hunk: line } : { left: line, right: line }));
  return rows;
}
