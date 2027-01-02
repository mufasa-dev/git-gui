const MARKDOWN = /\.(md|markdown|mdown|mkd)$/i;
const EXTENSION = /\.(md|markdown|mdown|mkd|txt)$/i;

/** Nomes aceitos, do preferido ao último. Comparados sem acento, hífen, espaço ou maiúscula. */
const NAMES: RegExp[] = [
  /^readme$/,
  /^leiame$/,
  // README traduzido: README.pt-BR.md, README_en.md
  /^readme[._-][a-z]{2,3}([_-][a-z]{2,4})?$/,
  // Espanhol, italiano, francês e alemão
  /^(leeme|leame|leggimi|lisezmoi|liesmich)$/,
  // Japonês
  /^(はじめに)?お読みください$/,
];

function nameRank(fileName: string): number {
  // Só .md, .txt e afins, ou sem extensão: "readme.ts" é código, não um README traduzido.
  if (fileName.includes(".") && !EXTENSION.test(fileName)) return -1;
  const name = fileName.replace(EXTENSION, "").toLowerCase();
  // Tira só os acentos latinos: no japonês, a marca faz parte da letra (だ).
  const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  const compact = plain.replace(/[\s_-]+/g, "");
  return NAMES.findIndex((pattern) => pattern.test(compact) || pattern.test(plain));
}

const extensionRank = (fileName: string) => (MARKDOWN.test(fileName) ? 0 : /\.txt$/i.test(fileName) ? 2 : 1);

/**
 * Arquivo de apresentação da pasta: README.md; sem ele, LEIA-ME.md e similares. Um Markdown
 * de qualquer nome vem antes de um README sem extensão ou `.txt`, que não têm formatação.
 */
export function findReadme<T extends { name: string; isDir: boolean }>(entries: readonly T[]): T | undefined {
  return entries
    .filter((entry) => !entry.isDir && nameRank(entry.name) >= 0)
    .sort((a, b) =>
      extensionRank(a.name) - extensionRank(b.name)
      || nameRank(a.name) - nameRank(b.name)
      || a.name.localeCompare(b.name))[0];
}
