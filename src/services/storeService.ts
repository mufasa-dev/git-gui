import { Store } from "@tauri-apps/plugin-store";
import type { Repo } from "../models/Repo.model";
import type { MultiDashboardConfig } from "../models/MultiDashboard.model";

const REPOS_KEY = "repos";
const ACTIVE_KEY = "activeRepo";

let store: Store;

async function initStore() {
  store = await Store.load(".settings.dat");
}

export async function saveRepos(repos: Repo[]) {
  if (!store) await initStore();
  const uniquePaths = [...new Set(repos.map(r => r.path))];
  await store.set(REPOS_KEY, uniquePaths);
  await store.save();
}

export async function loadRepos(): Promise<string[]> {
  if (!store) await initStore();
  const repos = await store.get<string[]>(REPOS_KEY);
  return repos ?? [];
}

export async function saveActiveRepo(path: string | null) {
  if (!store) await initStore();
  await store.set(ACTIVE_KEY, path);
  await store.save();
}

export async function loadActiveRepo(): Promise<string | null> {
  if (!store) await initStore();
  const active = await store.get<string | null>(ACTIVE_KEY);
  return active ?? null;
}

const AUTO_FETCH_KEY = "autoFetchMinutes";

/** Intervalo do fetch automático em minutos (0 = desligado). */
export async function saveAutoFetchMinutes(minutes: number) {
  if (!store) await initStore();
  await store.set(AUTO_FETCH_KEY, minutes);
  await store.save();
}

export async function loadAutoFetchMinutes(): Promise<number | null> {
  if (!store) await initStore();
  return (await store.get<number>(AUTO_FETCH_KEY)) ?? null;
}

// ── Dashboards multi-projeto ───────────────────────────────────────────────
const MULTI_DASHBOARDS_KEY = "multiDashboards";
const ACTIVE_MULTI_DASHBOARD_KEY = "activeMultiDashboard";

export async function saveMultiDashboards(dashboards: MultiDashboardConfig[]) {
  if (!store) await initStore();
  await store.set(MULTI_DASHBOARDS_KEY, dashboards);
  await store.save();
}

export async function loadMultiDashboards(): Promise<MultiDashboardConfig[]> {
  if (!store) await initStore();
  const dashboards = await store.get<MultiDashboardConfig[]>(MULTI_DASHBOARDS_KEY);
  return Array.isArray(dashboards) ? dashboards : [];
}

export async function saveActiveMultiDashboard(id: string | null) {
  if (!store) await initStore();
  await store.set(ACTIVE_MULTI_DASHBOARD_KEY, id);
  await store.save();
}

export async function loadActiveMultiDashboard(): Promise<string | null> {
  if (!store) await initStore();
  const id = await store.get<string | null>(ACTIVE_MULTI_DASHBOARD_KEY);
  return id ?? null;
}