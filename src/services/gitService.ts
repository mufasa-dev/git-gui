import { Channel, invoke } from "@tauri-apps/api/core";
import { Branch, BranchFileContentResponse, BranchFileMetadataResponse } from "../models/Banch.model";
import { Diff } from "../models/Diff.model";
import { GitPullResult } from "../models/Pull.model";
import { Commit, FileEntry } from "../models/Commit.model";
import { CodeChurnPoint, CoverageStats } from "../models/Dashboard.model";
import { Stash } from "../models/Stash.model";
import { Tag, TagKind } from "../models/Tag.model";
import { LocalChange } from "../models/LocalChanges.model";

export async function validateRepo(path: string): Promise<string> {
  return await invoke("open_repo", { path });
}

export async function getBranches(path: string): Promise<string[]> {
  return await invoke("list_branches", { path });
}

export async function getRemoteBranches(path: string): Promise<string[]> {
  return await invoke("list_remote_branches", { path });
}

export async function getBranchStatus(repoPath: string): Promise<Branch[]> {
  return await invoke<Branch[]>(
    "get_branch_status",
    { repoPath }
  );
}

export type RepositorySnapshot = {
  branches: Branch[];
  remoteBranches: string[];
  activeBranch: string | null;
  localChanges: LocalChange[];
  localChangesCount: number;
  gitRevision: string | null;
  statusSignature: string;
};

export async function getRepositorySnapshot(repoPath: string): Promise<RepositorySnapshot> {
  return await invoke<RepositorySnapshot>("get_repository_snapshot", { path: repoPath });
}

export async function getCurrentBranch(repoPath: string): Promise<string> {
  return await invoke("get_current_branch", { path: repoPath });
}

export async function checkoutBranch(repoPath: string, branch: string): Promise<string> {
  return await invoke("checkout_branch", { repoPath, branch });
}

export async function getCommits(path: string, branch: string, limit?: number, skip?: number) {
  const args: { path: string; branch: string; limit?: number; skip?: number } = { path, branch };
  if (limit !== undefined) args.limit = limit;
  if (skip !== undefined && skip > 0) args.skip = skip;

  return await invoke<{ hash: string; message: string; author: string; date: string }[]>(
    "list_commits",
    args
  );
}

export async function getUserCommits(path: string, branch: string, email: string) {
  return await invoke<{ hash: string; message: string; author: string; date: string }[]>(
    "list_user_commits",
    { path, branch, email }
  );
}

export async function getLastCommitForPath(path: string, branch: string, filePath: string) {
  return await invoke<Commit>(
    "get_last_commit_for_path",
    { path, branch, filePath }
  );
}

export async function getPathHistory(path: string, branch: string, filePath: string) {
  return await invoke<Commit[]>(
    "get_path_history",
    { path, branch, filePath }
  );
}

/** Lista a pasta sem o último commit (rápido). Se a pasta já estiver no cache
 *  do backend, os itens já vêm com o último commit preenchido. */
export async function listDirectoryQuick(repoPath: string, branch: string, folderPath: string) {
  return await invoke<FileEntry[]>(
    "list_directory",
    { repoPath, branch, folderPath }
  );
}

export type DirectoryCommitUpdate = { path: string; lastCommit: Commit | null };

/**
 * Último commit de cada item da pasta, entregue item por item em `onUpdate`
 * conforme o git termina cada um. Um pedido novo no mesmo repositório cancela
 * o anterior; nesse caso a Promise resolve com `false`.
 */
export async function streamDirectoryCommits(
  repoPath: string,
  branch: string,
  folderPath: string,
  onUpdate: (update: DirectoryCommitUpdate) => void,
): Promise<boolean> {
  const channel = new Channel<DirectoryCommitUpdate>();
  channel.onmessage = onUpdate;
  return await invoke<boolean>("stream_directory_commits", { repoPath, branch, folderPath, onUpdate: channel });
}

/** Interrompe o streaming de commits em andamento neste repositório. */
export async function cancelDirectoryCommits(repoPath: string): Promise<void> {
  await invoke("cancel_directory_commits", { repoPath });
}

/** Diff de um arquivo entre duas branches/revisões (`base` → `target`). */
export async function getBranchFileDiff(repoPath: string, base: string, target: string, filePath: string): Promise<Diff> {
  return await invoke<Diff>("get_branch_file_diff", { repoPath, base, target, filePath });
}

/** Lê uma imagem de uma revisão (`<branch>:<caminho>`) como data URL. */
export async function loadGitImage(repoPath: string, branch: string, filePath: string): Promise<string> {
  return await invoke<string>("load_git_image_base64", { repoPath, spec: `${branch}:${filePath}` });
}

export async function listDirectory(repoPath: string, branch: string, folderPath: string) {
  return await invoke<FileEntry[]>(
    "list_directory_with_commits",
    { repoPath, branch, folderPath }
  );
}

export async function getCommitDetails(path: string, hash: string) {
  return await invoke<{
    hash: string;
    authorName: string;
    authorEmail: string;
    authorDate: string;
    subject: string;
    files: { file: string; changes: string }[];
  }>("get_commit_details", { path, hash });
}

export async function getLocalChanges(path: string): Promise<LocalChange[]> {
  return await invoke<LocalChange[]>("list_local_changes", { path });
}

export type RepositoryStatus = {
  hasChanges: boolean;
  changeCount: number;
  head: string;
  branch: string;
};

export async function getRepositoryStatus(path: string): Promise<RepositoryStatus> {
  return await invoke<RepositoryStatus>("get_repository_status", { path });
}

/** Contagem leve de alterações de vários repositórios (null = erro ao consultar). */
export async function getRepositoriesChangeCounts(paths: string[]): Promise<Record<string, number | null>> {
  return await invoke<Record<string, number | null>>("get_repositories_change_counts", { paths });
}

export async function ignoreFile(repoPath: string, filePath: string): Promise<string> {
  return await invoke<string>("ignore_file", { path: repoPath, filePath });
}

export async function stageFiles(repoPath: string, paths: string[]) {
  return await invoke("stage_files", { path: repoPath, files: paths });
}

export async function unstageFiles(repoPath: string, paths: string[]) {
  return await invoke("unstage_files", { path: repoPath, files: paths });
}

export async function discard_changes(repoPath: string, paths: string[]) {
  return await invoke("discard_changes", { path: repoPath, files: paths });
}

export async function getDiff(
  repoPath: string,
  file: string,
  staged: boolean = false,
  status?: string,
  maxLines?: number
): Promise<Diff> {
  let relativeFile =file;
  if (file.startsWith(repoPath)) {
    relativeFile = file.replace(repoPath + "/", "");
  }
  return await invoke<Diff>("get_diff", {
    repoPath,
    file: relativeFile,
    staged,
    status: status ?? null,
    maxLines: maxLines ?? null,
  });
}

export async function commit(
  repoPath: string,
  message: string,
  description: string,
  amend: boolean
): Promise<string> {
  return await invoke("git_commit", {
    repoPath,
    message,
    description,
    amend,
  });
}

export async function getCommitFileDiff(
  repoPath: string,
  commitSha: string,
  filePath: string
): Promise<any> {
  return await invoke("get_commit_file_diff", {
    repoPath,
    commitSha,
    filePath
  });
}

export async function pushRepo(
  repoPath: string,
  remote: string = "origin",
  branch: string = "HEAD",
  token?: string,
  provider?: string,
  forceWithLease: boolean = false
): Promise<string> {
  await waitForBackgroundFetch(repoPath);
  return await invoke("push_repo", { path: repoPath, remote, branch, token, provider, forceWithLease });
}

export function isPushRejected(error: unknown): boolean {
  const message = String(error).toLowerCase();
  return message.includes("[rejected]") || message.includes("non-fast-forward")
    || message.includes("fetch first") || message.includes("updates were rejected");
}

export async function pull(repoPath: string, branch: string, token?: string, provider?: string): Promise<GitPullResult> {
  await waitForBackgroundFetch(repoPath);
  try {
    const result = await invoke<GitPullResult>("git_pull", { repoPath, branch, token, provider  });
    return result;
  } catch (err: any) {
    throw new Error(err);
  }
}

export async function pullBranchWithoutCheckout(
  repoPath: string,
  branch: string,
  token?: string,
  provider?: string,
): Promise<string> {
  await waitForBackgroundFetch(repoPath);
  return await invoke<string>("pull_branch_without_checkout", { repoPath, branch, token, provider });
}

export async function configPullMode(repoPath: string, mode: "merge" | "rebase" | "ff"): Promise<void> {
  try {
    await invoke("git_config_pull", { repoPath, mode });
  } catch (err: any) {
    throw new Error(err);
  }
}

/** Fetch automático em andamento, por repositório. */
const backgroundFetches = new Map<string, Promise<unknown>>();

/** Dois comandos de rede ao mesmo tempo disputam as mesmas referências e um deles falha. */
async function waitForBackgroundFetch(repoPath: string) {
  await backgroundFetches.get(repoPath)?.catch(() => undefined);
}

export async function fetchRepo(
  path: string,
  remote: string,
  token?: string,
  provider?: string,
  options: { prune?: boolean; background?: boolean } = {},
): Promise<string> {
  const run = () => invoke<string>("fetch_repo", {
    repoPath: path, remote, token, provider,
    prune: options.prune ?? false,
    background: options.background ?? false,
  });
  await waitForBackgroundFetch(path);
  if (!options.background) return await run();

  const promise = run().finally(() => backgroundFetches.delete(path));
  backgroundFetches.set(path, promise);
  return await promise;
}

export async function createBranch(branchName: string, branchType: string, checkout: boolean, baseBranch: string, repoPath: string) {
  return await invoke<string>("create_branch", {
    repoPath,
    branchName,
    branchType,
    baseBranch,
    checkout,
  });
}

export async function listStashes(repoPath: string): Promise<Stash[]> {
  return await invoke<Stash[]>("list_stashes", { repoPath });
}

export async function createStash(
  repoPath: string,
  message: string,
  includeUntracked: boolean,
  keepIndex: boolean,
  stagedOnly: boolean,
): Promise<string> {
  return await invoke<string>("create_stash", {
    repoPath,
    message: message.trim() || null,
    includeUntracked,
    keepIndex,
    stagedOnly,
  });
}

export async function getStashDiff(repoPath: string, reference: string): Promise<Diff> {
  return await invoke<Diff>("get_stash_diff", { repoPath, reference });
}

export async function applyStash(repoPath: string, reference: string, restoreIndex = false): Promise<string> {
  return await invoke<string>("apply_stash", { repoPath, reference, restoreIndex });
}

export async function popStash(repoPath: string, reference: string, restoreIndex = false): Promise<string> {
  return await invoke<string>("pop_stash", { repoPath, reference, restoreIndex });
}

export async function dropStash(repoPath: string, reference: string): Promise<string> {
  return await invoke<string>("drop_stash", { repoPath, reference });
}

export async function clearStashes(repoPath: string): Promise<string> {
  return await invoke<string>("clear_stashes", { repoPath });
}

export async function applyStashToBranch(
  repoPath: string,
  reference: string,
  targetBranch: string,
  restoreIndex = false,
): Promise<string> {
  return await invoke<string>("apply_stash_to_branch", {
    repoPath,
    reference,
    targetBranch,
    restoreIndex,
  });
}

export async function stashChanges(repoPath: string) {
  return createStash(repoPath, "", true, false, false);
}

export async function stashPop(repoPath: string) {
  const stashes = await listStashes(repoPath);
  if (!stashes.length) throw new Error("Nenhum stash disponível");
  return popStash(repoPath, stashes[0].reference);
}

export async function resetHard(repoPath: string) {
  return await invoke("reset_hard", { repoPath });
}

export async function listTags(repoPath: string): Promise<Tag[]> {
  return await invoke<Tag[]>("list_tags", { repoPath });
}

export async function createTag(
  repoPath: string,
  name: string,
  targetCommit: string,
  kind: TagKind,
  message: string,
): Promise<string> {
  return await invoke<string>("create_tag", {
    repoPath,
    name: name.trim(),
    targetCommit,
    kind,
    message: message.trim() || null,
  });
}

export async function editTagMessage(repoPath: string, name: string, message: string): Promise<string> {
  return await invoke<string>("edit_tag_message", { repoPath, name, message: message.trim() });
}

export async function renameTag(repoPath: string, oldName: string, newName: string): Promise<string> {
  return await invoke<string>("rename_tag", { repoPath, oldName, newName: newName.trim() });
}

export async function deleteTag(repoPath: string, name: string): Promise<string> {
  return await invoke<string>("delete_tag", { repoPath, name });
}

export async function checkoutTag(repoPath: string, name: string): Promise<string> {
  return await invoke<string>("checkout_tag", { repoPath, name });
}

export async function getTagDiff(repoPath: string, name: string): Promise<Diff> {
  return await invoke<Diff>("get_tag_diff", { repoPath, name });
}

export async function pushTag(
  repoPath: string,
  remote: string,
  name: string | null,
  all: boolean,
  token?: string,
  provider?: string,
): Promise<string> {
  return await invoke<string>("push_tag", { repoPath, remote, name, all, token, provider });
}

export async function deleteRemoteTag(
  repoPath: string,
  remote: string,
  name: string,
  token?: string,
  provider?: string,
): Promise<string> {
  return await invoke<string>("delete_remote_tag", { repoPath, remote, name, token, provider });
}

export async function openPullRequestUrl(path: string, branch: string) {
  return await invoke("open_pull_request", { path, branch });
}

/** "default" avança a branch quando dá; "no-ff" sempre cria o commit de merge; "squash" junta tudo num commit. */
export type MergeMode = "default" | "no-ff" | "squash";

export type MergePreview = {
  /** Mensagens dos commits que o merge traria, do mais novo para o mais antigo. */
  subjects: string[];
  fastForward: boolean;
};

export async function getMergePreview(repoPath: string, fromBranch: string, toBranch: string): Promise<MergePreview> {
  return await invoke<MergePreview>("get_merge_preview", { repoPath, fromBranch, toBranch });
}

export async function mergeBranch(
  repoPath: string,
  fromBranch: string,
  toBranch: string,
  mode: MergeMode = "default",
  message?: string,
): Promise<OperationResult> {
  return await invoke<OperationResult>("merge_branch", { repoPath, fromBranch, toBranch, mode, message: message ?? null });
}

export type CleanupBranch = {
  name: string;
  sha: string;
  subject: string;
  /** Data do último commit, em segundos. */
  date: number;
  merged: boolean;
  /** O conteúdo está na base com outros commits (PR com squash ou rebase). */
  squashed: boolean;
  /** A branch remota foi apagada. */
  gone: boolean;
  /** Commits que podem se perder se ela for apagada. */
  uniqueCommits: number;
};

export type BranchRef = { name: string; sha: string };
export type BranchRefResult = BranchRef & { error: string | null };

export async function listCleanupBranches(repoPath: string, base?: string): Promise<{ base: string; branches: CleanupBranch[] }> {
  return await invoke("list_cleanup_branches", { repoPath, base: base ?? null });
}

export async function deleteBranches(repoPath: string, branches: BranchRef[]): Promise<BranchRefResult[]> {
  return await invoke("delete_branches", { repoPath, branches });
}

export async function restoreBranches(repoPath: string, branches: BranchRef[]): Promise<BranchRefResult[]> {
  return await invoke("restore_branches", { repoPath, branches });
}

export type SecretFinding = {
  id: string;
  /** Segredo numa linha, arquivo sensível (.env, chave...) ou arquivo muito grande. */
  kind: "secret" | "file" | "large";
  rule: string;
  file: string;
  line: number | null;
  /** Só o começo do valor; o resto nunca sai do backend. */
  preview: string | null;
  size: number | null;
};

/** Procura segredos no que está preparado. `amend`: inclui o commit que será refeito. */
export async function scanStagedSecrets(repoPath: string, amend: boolean): Promise<SecretFinding[]> {
  return await invoke<SecretFinding[]>("scan_staged_secrets", { repoPath, amend });
}

export async function ignoreSecretFindings(repoPath: string, ids: string[]): Promise<void> {
  await invoke("ignore_secret_findings", { repoPath, ids });
}

export type RebaseCommit = {
  hash: string;
  author: string;
  date: string;
  message: string;
  /** Já está em alguma branch remota. */
  published: boolean;
};

export type RebasePlan = {
  branch: string;
  head: string;
  base: string | null;
  /** Do mais antigo para o mais novo. */
  commits: RebaseCommit[];
  dirty: boolean;
};

export type RebaseStep = { hash: string; action: "pick" | "fixup" | "drop"; message?: string };

/** Commits de `from` (o mais antigo) até o HEAD. */
export async function getRebasePlan(repoPath: string, from: string): Promise<RebasePlan> {
  return await invoke<RebasePlan>("get_rebase_plan", { repoPath, from });
}

/** `steps` vai do mais antigo para o mais novo e contém todos os commits do plano. */
export async function startInteractiveRebase(
  repoPath: string,
  from: string,
  head: string,
  steps: RebaseStep[],
): Promise<OperationResult> {
  return await invoke<OperationResult>("start_interactive_rebase", { repoPath, from, head, steps });
}

export type ConflictWorkspace = {
  workspace_path: string;
  source_branch: string;
  target_branch: string;
  expected_head_sha: string;
  conflicts: string[];
};

export type ConflictWorkspaceStatus = {
  conflicts: string[];
  changed_files: string[];
  clean: boolean;
};

export async function preparePRConflict(
  repoPath: string,
  sourceBranch: string,
  targetBranch: string,
  token?: string,
  provider?: string,
): Promise<ConflictWorkspace> {
  return await invoke("prepare_pr_conflict", {
    repoPath,
    sourceBranch,
    targetBranch,
    token,
    provider,
  });
}

export async function getPRConflictStatus(workspacePath: string): Promise<ConflictWorkspaceStatus> {
  return await invoke("get_pr_conflict_status", { workspacePath });
}

export async function commitPRConflict(
  workspacePath: string,
  sourceBranch: string,
  expectedHeadSha: string,
  message: string,
  token?: string,
  provider?: string,
): Promise<{ commit_sha: string; pushed: boolean }> {
  return await invoke("commit_pr_conflict", {
    workspacePath,
    sourceBranch,
    expectedHeadSha,
    message,
    token,
    provider,
  });
}

export async function cleanupPRConflict(repoPath: string, workspacePath: string): Promise<void> {
  await invoke("cleanup_pr_conflict", { repoPath, workspacePath });
}

export async function saveFile(path: string = '', content: string) {
  return await invoke("save_file", { path, content });
}

export async function checkoutRemoteBranch(repoPath: string, branchName: string) {
  return await invoke("checkout_remote_branch", { repoPath, branchName });
}

export async function deleteBranch(repoPath: string, branch: string, force: boolean = false) {
  return await invoke("delete_branch", { path: repoPath, branch: branch, force: force });
}

export async function deleteRemoteBranch(
  repoPath: string,
  branch: string,
  remote: string = "origin",
  token?: string,
  provider?: string,
) {
  return await invoke("delete_remote_branch", { path: repoPath, branch, remote, token, provider });
}

export async function getGitConfig(path: string, key: string): Promise<string> {
  return await invoke("get_git_config", { path, key });
}

export async function setGitConfig(path: string, key: string, value: string): Promise<void> {
  // Executa: git config --local <key> <value>
  await invoke("set_git_config", { path, key, value });
}

export async function listBranchFiles(repoPath: string, branch: string): Promise<string[]> {
  return await invoke("list_branch_files", { path: repoPath, branch });
}

/** Arquivos que existem hoje na pasta do repositório (versionados + novos, sem ignorados/apagados). */
export async function listWorktreeFiles(repoPath: string): Promise<string[]> {
  return await invoke("list_worktree_files", { path: repoPath });
}

/** Itens de uma pasta como estão no disco (working tree), sem o último commit. */
export async function listWorktreeDirectory(repoPath: string, folderPath: string) {
  return await invoke<FileEntry[]>("list_worktree_directory", { repoPath, folderPath });
}

/** Lê uma imagem do disco (caminho absoluto) como data URL. */
export async function loadLocalImage(fullPath: string): Promise<string> {
  return await invoke<string>("load_image_base64", { path: fullPath });
}

export async function listBranchFilesWithSize(repoPath: string, branch: string): Promise<[string, number][]> {
  return await invoke("list_branch_files_with_size", { path: repoPath, branch });
}

/** `worktree`: lê o arquivo do disco (como está agora) em vez da versão da branch. */
export async function getBranchFileContent(
  repoPath: string,
  branch: string,
  filePath: string,
  worktree = false,
): Promise<BranchFileContentResponse> {
  return await invoke("get_branch_file_content", { path: repoPath, branch, filePath, worktree });
}

export async function getBranchFilePage(
  repoPath: string,
  branch: string,
  filePath: string,
  startLine: number,
  worktree = false,
): Promise<BranchFileContentResponse> {
  return await invoke("get_branch_file_page", { path: repoPath, branch, filePath, startLine, worktree });
}

export async function getBranchFileMetadata(
  repoPath: string,
  branch: string,
  filePath: string,
  worktree = false,
): Promise<BranchFileMetadataResponse> {
  return await invoke("get_file_metadata", { path: repoPath, branch, filePath, worktree });
}

export async function getCodeCoverageRatio(path: string, branch: string): Promise<CoverageStats> {
  return await invoke("get_code_coverage_ratio", { path, branch });
}

export async function getCodeChurn(path: string, branch: string, days: number): Promise<CodeChurnPoint[]> {
  return await invoke("get_code_churn", { path, branch, days });
}

export async function getMostModifiedFiles(path: string, branch: string): Promise<any[]> {
  try {
    return await invoke("get_most_modified_files", { path, branch });
  } catch (error) {
    console.error("Erro ao buscar hotspots:", error);
    return [];
  }
}

export async function getUserMostModifiedFiles(path: string, branch: string, email: string): Promise<any[]> {
  try {
    return await invoke("get_user_most_modified_files", { path, branch, email });
  } catch (error) {
    console.error("Erro ao buscar hotspots:", error);
    return [];
  }
}

export async function getRemoteUrl(path: string): Promise<string> {
  try {
    return await invoke("get_remote_url", { path });
  } catch (e) {
    console.error("Erro ao buscar URL remota", e);
    return "";
  }
}

export async function cloneRepository(
  url: string,
  targetPath: string,
  token?: string,
  provider?: string
): Promise<void> {
  try{
    return await invoke("clone_repo", { url, targetPath, token, provider });
  } catch (e) {
    throw e;
  }
}
/** Lê o conteúdo atual (em disco) de um arquivo do repositório para edição. */
export async function readWorktreeFile(repoPath: string, file: string): Promise<string> {
  return await invoke<string>("read_worktree_file", { repoPath, file });
}

/**
 * Mensagem que o git preparou para o commit de um merge/cherry-pick/revert em andamento
 * (`.git/MERGE_MSG`, sem as linhas de comentário). `null` quando não há operação em andamento.
 */
export async function getMergeMessage(repoPath: string): Promise<string | null> {
  return await invoke<string | null>("get_merge_message", { repoPath });
}

/** Grava no disco o conteúdo editado de um arquivo do repositório. */
export async function saveWorktreeFile(repoPath: string, file: string, content: string): Promise<void> {
  await invoke("save_worktree_file", { repoPath, file, content });
}

export type AmendInfo = {
  hasHead: boolean;
  hash?: string;
  subject?: string;
  body?: string;
  authorName?: string;
  authorEmail?: string;
  isCurrentUser?: boolean;
  isMerge?: boolean;
  isRoot?: boolean;
  pushed?: boolean;
  upstream?: string | null;
  operationInProgress?: string | null;
};

export async function getAmendInfo(repoPath: string): Promise<AmendInfo> {
  return await invoke<AmendInfo>("get_amend_info", { repoPath });
}

export async function listAmendChanges(repoPath: string): Promise<LocalChange[]> {
  return await invoke<LocalChange[]>("list_amend_changes", { repoPath });
}

export async function getAmendDiff(repoPath: string, file: string, maxLines?: number): Promise<Diff> {
  return await invoke<Diff>("get_amend_diff", { repoPath, file, maxLines: maxLines ?? null });
}

export async function removeFromAmend(repoPath: string, files: string[]): Promise<void> {
  await invoke("remove_from_amend", { repoPath, files });
}


export async function applyPatchToIndex(repoPath: string, patch: string, reverse: boolean): Promise<void> {
  await invoke("apply_patch_to_index", { repoPath, patch, reverse });
}

export type LineEndingChanges = { files: string[]; hasGitattributes: boolean };

export async function listLineEndingChanges(repoPath: string): Promise<LineEndingChanges> {
  return await invoke<LineEndingChanges>("list_line_ending_changes", { repoPath });
}

export async function normalizeLineEndings(repoPath: string, files: string[]): Promise<number> {
  return await invoke<number>("normalize_line_endings", { repoPath, files });
}

export async function createGitattributes(repoPath: string): Promise<void> {
  await invoke("create_gitattributes", { repoPath });
}

export async function discardPatch(repoPath: string, patch: string): Promise<void> {
  await invoke("discard_patch", { repoPath, patch });
}

export type CherryPickStatus = "applied" | "conflict" | "empty";

export type CherryPickResult = {
  status: CherryPickStatus;
  output: string;
  conflicted_files: string[];
};

export type CherryPickOptions = {
  /** Adiciona "(cherry picked from commit ...)" na mensagem (git cherry-pick -x). */
  recordOrigin?: boolean;
  /** Só aplica as mudanças, sem criar o commit (git cherry-pick --no-commit). */
  noCommit?: boolean;
  /** Para commits de merge: número do pai usado como linha principal (-m). */
  mainline?: number;
};

/** Aplica um commit na branch atual (git cherry-pick). */
export async function cherryPick(repoPath: string, hash: string, options: CherryPickOptions = {}): Promise<CherryPickResult> {
  return await invoke<CherryPickResult>("cherry_pick", {
    repoPath,
    hash,
    recordOrigin: Boolean(options.recordOrigin),
    noCommit: Boolean(options.noCommit),
    mainline: options.mainline ?? null,
  });
}

/** Desfaz um cherry-pick que parou com conflitos. */
export async function cherryPickAbort(repoPath: string): Promise<void> {
  await invoke("cherry_pick_abort", { repoPath });
}

export type OperationKind = "merge" | "squash" | "rebase" | "cherry-pick" | "revert";

/** Operação do git parada no meio, esperando o usuário continuar ou abortar. */
export type OperationInfo = {
  kind: OperationKind;
  conflictedFiles: string[];
  /** Passo atual e total (só no rebase). */
  step: number | null;
  total: number | null;
  /** Branch sendo rebaseada. */
  branch: string | null;
  /** Commit em que a operação parou. */
  commitSha: string | null;
  commitSubject: string | null;
  /** Mensagem preparada pelo git para o commit que conclui a operação. */
  message: string | null;
  /** Não sobrou nenhuma mudança para commitar. */
  empty: boolean;
  canSkip: boolean;
};

export type OperationResult = {
  status: "done" | "conflict" | "empty" | "stopped" | "up-to-date";
  conflictedFiles: string[];
};

export async function getOperation(repoPath: string): Promise<OperationInfo | null> {
  return await invoke<OperationInfo | null>("get_operation", { repoPath });
}

/** Depois de um comando que falhou: true se ele parou com conflitos para resolver. */
export async function stoppedOnConflict(repoPath: string): Promise<boolean> {
  const operation = await getOperation(repoPath).catch(() => null);
  return !!operation && operation.conflictedFiles.length > 0;
}

/** `message` substitui a mensagem preparada pelo git (ignorada no rebase). */
export async function continueOperation(repoPath: string, kind: OperationKind, message?: string): Promise<OperationResult> {
  return await invoke<OperationResult>("continue_operation", { repoPath, kind, message: message ?? null });
}

export async function skipOperation(repoPath: string, kind: OperationKind): Promise<OperationResult> {
  return await invoke<OperationResult>("skip_operation", { repoPath, kind });
}

export async function abortOperation(repoPath: string, kind: OperationKind): Promise<void> {
  await invoke("abort_operation", { repoPath, kind });
}

/** Cria um commit que desfaz outro. `mainline`: pai principal, só para commits de merge. */
export async function revertCommit(repoPath: string, hash: string, mainline?: number): Promise<OperationResult> {
  return await invoke<OperationResult>("revert_commit", { repoPath, hash, mainline: mainline ?? null });
}

export type BranchPublishState = {
  /** A branch já existe no remoto (dá para abrir PR a partir dela). */
  published: boolean;
  hasRemote: boolean;
  remoteBranch: string | null;
};

export async function getBranchPublishState(repoPath: string, branch: string): Promise<BranchPublishState> {
  return await invoke<BranchPublishState>("get_branch_publish_state", { repoPath, branch });
}
