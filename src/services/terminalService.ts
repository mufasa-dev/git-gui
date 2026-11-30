import { invoke } from "@tauri-apps/api/core";

export type ShellInfo = {
  id: string;
  name: string;
  path: string;
  args: string[];
  /** "powershell" | "cmd" | "bash" | "shell" */
  icon: string;
};

export async function listTerminalShells(): Promise<ShellInfo[]> {
  return await invoke("list_terminal_shells");
}

export async function spawnTerminal(id: string, shellId: string, cwd: string, cols: number, rows: number): Promise<void> {
  await invoke("terminal_spawn", { id, shellId, cwd, cols, rows });
}

export async function writeTerminal(id: string, data: string): Promise<void> {
  await invoke("terminal_write", { id, data });
}

export async function resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
  await invoke("terminal_resize", { id, cols, rows });
}

export async function killTerminal(id: string): Promise<void> {
  await invoke("terminal_kill", { id });
}
