import { invoke } from "@tauri-apps/api/core";

export type ReflogKind =
  | "commit" | "amend" | "initial" | "checkout" | "reset" | "merge" | "pull"
  | "rebase" | "cherry-pick" | "revert" | "branch" | "other";

export type ReflogEntry = {
  index: number;
  sha: string;
  /** Segundos desde 1970. */
  timestamp: number;
  action: string;
  message: string;
  subject: string;
  kind: ReflogKind;
};

export type UndoMode = "soft" | "keep" | "checkout";

export type UndoPreview = {
  available: boolean;
  /** "initial", "empty", "in_progress:<Estado>" ou "changed". */
  blockedReason: string | null;
  kind: ReflogKind;
  action: string;
  message: string;
  subject: string;
  timestamp: number;
  currentSha: string;
  targetSha: string;
  targetSubject: string;
  mode: UndoMode;
  checkoutTarget: string | null;
  /** Já foi enviado ao remoto: o próximo push vai precisar de force. */
  pushed: boolean;
  steps: number;
};

export type ResetMode = "soft" | "mixed" | "keep" | "hard";

/** Histórico de ações do HEAD (reflog), da mais recente para a mais antiga. */
export async function getReflog(repoPath: string, limit = 100): Promise<ReflogEntry[]> {
  return await invoke<ReflogEntry[]>("get_reflog", { path: repoPath, limit });
}

/** O que "Desfazer" faria agora (sem mudar nada). */
export async function getUndoPreview(repoPath: string): Promise<UndoPreview> {
  return await invoke<UndoPreview>("get_undo_preview", { path: repoPath });
}

/** Desfaz a última ação. Falha com "changed" se o HEAD mudou desde a prévia. */
export async function undoLastAction(repoPath: string, expectedSha: string): Promise<UndoPreview> {
  return await invoke<UndoPreview>("undo_last_action", { path: repoPath, expectedSha });
}

/** Volta a branch atual para um commit do histórico. */
export async function resetToCommit(repoPath: string, sha: string, mode: ResetMode): Promise<void> {
  await invoke("reset_to_commit", { path: repoPath, sha, mode });
}

export type BlameCommit = {
  sha: string;
  author: string;
  email: string;
  /** Segundos desde 1970. */
  time: number;
  summary: string;
  uncommitted: boolean;
};

export type BlameResult = {
  commits: BlameCommit[];
  /** Índice do commit (em `commits`) de cada linha do arquivo. */
  lines: number[];
};

/** Autoria por linha. `worktree`: da cópia local (inclui linhas não commitadas). */
export async function blameFile(repoPath: string, branch: string, worktree: boolean, filePath: string): Promise<BlameResult> {
  return await invoke<BlameResult>("blame_file", { path: repoPath, branch, worktree, filePath });
}
