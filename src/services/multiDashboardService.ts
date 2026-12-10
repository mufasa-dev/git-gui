import { getCommits, getRepositorySnapshot, listBranchFilesWithSize } from "./gitService";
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

export function getCachedProjectData(repoPath: string): MultiDashboardProjectData | undefined {
  return cache.get(normalizeProjectPath(repoPath));
}

async function fetchProjectData(repoPath: string): Promise<MultiDashboardProjectData> {
  const name = projectNameFromPath(repoPath);
  try {
    const snapshot = await getRepositorySnapshot(repoPath);
    const branch = (snapshot.activeBranch || "").replace("* ", "");
    const branchStatus = snapshot.branches.find(b => b.name.replace("* ", "") === branch);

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
export function loadProjectData(repoPath: string, force = false): Promise<MultiDashboardProjectData> {
  const key = normalizeProjectPath(repoPath);
  const cached = cache.get(key);
  if (!force && cached?.status === "ready" && cached.loadedAt && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return Promise.resolve(cached);
  }

  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = runLimited(() => fetchProjectData(repoPath))
    .then(data => {
      cache.set(key, data);
      return data;
    })
    .finally(() => inFlight.delete(key));

  inFlight.set(key, promise);
  return promise;
}
