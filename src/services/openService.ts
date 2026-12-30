import { invoke } from "@tauri-apps/api/core";

export async function openConsole(path: string): Promise<string> {
  return await invoke("open_console", { path });
}

export async function openFileManager(path: string): Promise<string[]> {
  return await invoke("open_file_manager", { path });
}

export async function openBrowser(url: string): Promise<string[]> {
  return await invoke("open_browser", { url });
}

export async function openVsCode(path: string): Promise<void> {
  await invoke("open_vscode", { path });
}

export async function openVsCodeDiff(repoPath: string, filePath: string): Promise<void> {
  await invoke("open_vscode_git_diff", { repoPath, filePath });
}

/** Abre um arquivo do repositório no programa padrão do sistema (leitor de PDF, Word, player...). */
export async function openInDefaultApp(repoPath: string, file: string): Promise<void> {
  await invoke("open_in_default_app", { repoPath, file });
}

export async function openBash(path: string): Promise<string[]> {
  return await invoke("open_git_bash", { path });
}

export async function openRepositoryBrowser(path: string): Promise<string[]> {
  return await invoke("open_repo_in_browser", { path });
}