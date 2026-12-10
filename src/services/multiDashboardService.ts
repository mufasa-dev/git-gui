import { getBranches, getCommits, getCurrentBranch, getRemoteBranches, getRepositorySnapshot, listBranchFilesWithSize } from "./gitService";
import type { MultiDashboardConfig } from "../models/MultiDashboard.model";
import type { MultiDashboardProjectData } from "../models/MultiDashboard.model";

/** Mesmo limite do dashboard de um projeto só. */
export const MULTI_DASHBOARD_COMMIT_LIMIT = 10_000;
/** Quantos projetos são carregados em paralelo (evita travar o backend com muitos `git log`). */
const MAX_PARALLEL_LOADS = 3;
/** Dados mais novos que isso são reaproveitados ao trocar de dashboard. */
const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map<string, MultiDashboardProjectData>();
const inFlight = new Map<string, Promise<MultiDashboardProjectData>>();

let running = 0;
const queue: Array<() => void> = [];

const runLimited = <T>(task: () => Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const start = () => {
      running++;
      task().then(resolve, reject).finally(() => {
        running--;
        queue.shift()?.();
      });
    };
    if (running < MAX_PARALLEL_LOADS) start();
    else queue.push(start);
  });

export const projectNameFromPath = (repoPath: string) =>
  repoPath.split(/[\\/]/).filter(Boolean).pop() || repoPath;

export const normalizeProjectPath = (repoPath: string) =>
  repoPath.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

export const emptyProjectData = (repoPath: string): MultiDashboardProjectData => ({
  path: repoPath,
  name: projectNameFromPath(repoPath),
  status: "loading",
  branchesCount: 0,
  remoteBranchesCount: 0,
  localChangesCount: 0,
  ahead: 0,
  behind: 0,
  commits: [],
  commitsCapped: false,
  files: [],
});

const cacheKey = (repoPath: string, branch?: string) => `${normalizeProjectPath(repoPath)}|${branch ?? ""}`;

/** Branch escolhida para o projeto no dashboard (`undefined` = branch atual). */
export const branchForProject = (dashboard: MultiDashboardConfig | null | undefined, repoPath: string) =>
  dashboard?.branches?.[normalizeProjectPath(repoPath)];

export function getCachedProjectData(repoPath: string, branch?: string): MultiDashboardProjectData | undefined {
  return cache.get(cacheKey(repoPath, branch));
}

const cleanBranchName = (name: string) => name.replace(/^\*\s*/, "").trim();

export type BranchOptions = { current: string; local: string[]; remote: string[] };
const branchOptionsCache = new Map<string, { at: number; promise: Promise<BranchOptions> }>();

/** Branches locais e remotas do projeto (para o seletor). Cache curto de 1 min. */
export function loadBranchOptions(repoPath: string, force = false): Promise<BranchOptions> {
  const key = normalizeProjectPath(repoPath);
  const cached = branchOptionsCache.get(key);
  if (!force && cached && Date.now() - cached.at < 60_000) return cached.promise;

  const promise = Promise.all([
    getCurrentBranch(repoPath).catch(() => ""),
    getBranches(repoPath).catch(() => [] as string[]),
    getRemoteBranches(repoPath).catch(() => [] as string[]),
  ]).then(([current, localRaw, remoteRaw]) => {
    const local = [...new Set(localRaw.map(cleanBranchName).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const localSet = new Set(local);
    const remote = [...new Set(remoteRaw.map(cleanBranchName))]
      .filter(name => name && !name.includes("->") && !name.endsWith("/HEAD"))
      // Esconde remotas que já existem como branch local (origin/main quando há main).
      .filter(name => !localSet.has(name.slice(name.indexOf("/") + 1)))
      .sort((a, b) => a.localeCompare(b));
    return { current: cleanBranchName(current), local, remote };
  });
  promise.catch(() => branchOptionsCache.delete(key));
  branchOptionsCache.set(key, { at: Date.now(), promise });
  return promise;
}

async function fetchProjectData(repoPath: string, requestedBranch?: string): Promise<MultiDashboardProjectData> {
  const name = projectNameFromPath(repoPath);
  try {
    const snapshot = await getRepositorySnapshot(repoPath);
    const currentBranch = cleanBranchName(snapshot.activeBranch || "");
    const branch = requestedBranch || currentBranch;
    const branchStatus = snapshot.branches.find(b => cleanBranchName(b.name) === branch);

    // Repositório sem commits ainda: não há branch para consultar.
    const [rawCommits, rawFiles] = branch
      ? await Promise.all([
          getCommits(repoPath, branch, MULTI_DASHBOARD_COMMIT_LIMIT).catch(() => []),
          listBranchFilesWithSize(repoPath, branch).catch(() => [] as [string, number][]),
        ])
      : [[], [] as [string, number][]];

    const commits = (rawCommits as any[]).map(commit => ({
      ...commit,
      _projectPath: repoPath,
      _projectName: name,
    }));

    return {
      path: repoPath,
      name,
      status: "ready",
      branch: branch || undefined,
      currentBranch: currentBranch || undefined,
      branchesCount: snapshot.branches.length,
      remoteBranchesCount: snapshot.remoteBranches?.length ?? 0,
      localChangesCount: snapshot.localChangesCount ?? snapshot.localChanges?.length ?? 0,
      ahead: branchStatus?.ahead ?? 0,
      behind: branchStatus?.behind ?? 0,
      commits,
      commitsCapped: commits.length >= MULTI_DASHBOARD_COMMIT_LIMIT,
      files: rawFiles.map(([path, size]) => ({ path, size })),
      loadedAt: Date.now(),
    };
  } catch (error) {
    return {
      ...emptyProjectData(repoPath),
      branch: requestedBranch,
      status: "error",
      error: typeof error === "string" ? error : String(error),
      loadedAt: Date.now(),
    };
  }
}

/**
 * Carrega os dados de um projeto. Reaproveita o cache (até 5 min) a menos que
 * `force` seja true. Chamadas simultâneas para o mesmo projeto compartilham a Promise.
 */
export function loadProjectData(repoPath: string, force = false, branch?: string): Promise<MultiDashboardProjectData> {
  const key = cacheKey(repoPath, branch);
  const cached = cache.get(key);
  if (!force && cached?.status === "ready" && cached.loadedAt && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return Promise.resolve(cached);
  }

  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = runLimited(() => fetchProjectData(repoPath, branch))
    .then(data => {
      cache.set(key, data);
      return data;
    })
    .finally(() => inFlight.delete(key));

  inFlight.set(key, promise);
  return promise;
}
