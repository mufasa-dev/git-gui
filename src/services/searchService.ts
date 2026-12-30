import { Channel, invoke } from "@tauri-apps/api/core";

export type CodeSearchOptions = {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  /** Lista separada por vírgula, ex.: "src/**, *.ts". */
  include?: string;
  exclude?: string;
  maxResults?: number;
};

export type CodeSearchMatch = {
  path: string;
  line: number;
  column: number;
  text: string;
  cutStart: boolean;
  cutEnd: boolean;
};

export type CodeSearchResult = {
  matches: CodeSearchMatch[];
  truncated: boolean;
  cancelled: boolean;
};

/**
 * Pesquisa no conteúdo dos arquivos com `git grep`.
 * `worktree`: procura na cópia local (inclui arquivos novos); senão, no conteúdo da branch.
 */
export async function searchInFiles(
  repoPath: string,
  branch: string,
  worktree: boolean,
  options: CodeSearchOptions,
): Promise<CodeSearchResult> {
  return await invoke<CodeSearchResult>("search_in_files", { path: repoPath, branch, worktree, options });
}

export async function cancelSearch(): Promise<void> {
  await invoke("cancel_search");
}

export type HistorySearchOptions = { query: string; caseSensitive: boolean; regex: boolean };

/** Commit que mudou a quantidade de ocorrências do texto. */
export type HistoryMatch = {
  hash: string;
  files: string[];
  /** Ocorrências nas linhas adicionadas e nas removidas. */
  added: number;
  removed: number;
  /** Primeiras linhas encontradas. */
  samples: { added: boolean; text: string }[];
};

/** Procura commits que adicionaram ou removeram um texto; cada um chega por `onMatch`. */
export async function searchHistory(
  repoPath: string,
  branch: string,
  options: HistorySearchOptions,
  onMatch: (match: HistoryMatch) => void,
): Promise<{ truncated: boolean; cancelled: boolean }> {
  const channel = new Channel<HistoryMatch>();
  channel.onmessage = onMatch;
  return await invoke("search_history", { repoPath, branch, options, onMatch: channel });
}

export async function cancelHistorySearch(): Promise<void> {
  await invoke("cancel_history_search");
}
