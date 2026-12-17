import { invoke } from "@tauri-apps/api/core";

/**
 * Cola (copia) arquivos/pastas da cópia local para dentro de `targetDir` ("" = raiz).
 * Se o nome já existir, cria "nome - <copySuffix>.ext". Retorna os caminhos criados.
 */
export async function copyWorktreeEntries(repoPath: string, sources: string[], targetDir: string, copySuffix: string): Promise<string[]> {
  return await invoke<string[]>("copy_worktree_entries", { repoPath, sources, targetDir, copySuffix });
}

/** Move arquivos/pastas da cópia local para a lixeira do sistema. */
export async function deleteWorktreeEntries(repoPath: string, paths: string[]): Promise<void> {
  await invoke("delete_worktree_entries", { repoPath, paths });
}
