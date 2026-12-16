import { invoke } from "@tauri-apps/api/core";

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
