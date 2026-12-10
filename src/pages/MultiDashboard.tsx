import { createEffect, createMemo, createSignal, For, on, onMount, Show } from "solid-js";
import { Repo } from "../models/Repo.model";
import { MultiDashboardConfig, MultiDashboardProjectData } from "../models/MultiDashboard.model";
import {
  loadActiveMultiDashboard,
  loadMultiDashboards,
  saveActiveMultiDashboard,
  saveMultiDashboards,
} from "../services/storeService";
import {
  emptyProjectData,
  getCachedProjectData,
  loadProjectData,
  normalizeProjectPath,
  branchForProject,
} from "../services/multiDashboardService";
import { getCommitDetails } from "../services/gitService";
import { getGravatarUrl } from "../services/gravatarService";
import { useApp } from "../context/AppContext";
import { notify } from "../utils/notifications";
import { formatContributorName } from "../utils/user";
import { getRelativeTime } from "../utils/date";
import ContributionGraph from "../components/Dashboard/ContributionGraph";
import ActivityChart from "../components/Dashboard/ActivityChart";
import HourlyActivityChart from "../components/Dashboard/HourlyActivityChart";
import CommitTypeDistribution from "../components/Dashboard/CommitDistributionBar";
import LanguageBar from "../components/Dashboard/LanguageBar";
import ProjectCommitsDonut from "../components/Dashboard/ProjectCommitsDonut";
import { UserProfileDialog, UserProfileSource } from "../components/Config/UserProfile";
import MultiDashboardEditor from "../components/Dashboard/MultiDashboardEditor";
import ProjectBranchSelect from "../components/Dashboard/ProjectBranchSelect";
import Dialog from "../components/ui/Dialog";
import ConfirmModal from "../components/ui/ConfirmModal";
import CommitsModalList from "../components/commits/CommitsModalList";
import { CommitDetailsModal } from "../components/commits/CommitDetailsModal";

/** Uma cor fixa por posição do projeto no dashboard. */
const PROJECT_COLORS = [
  "#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6",
  "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#14b8a6",
  "#a855f7", "#eab308",
];
const colorFor = (index: number) => PROJECT_COLORS[index % PROJECT_COLORS.length];

const DAY_MS = 24 * 60 * 60 * 1000;
/** Valor especial do seletor de projeto do perfil: todos os projetos juntos. */
const ALL_PROJECTS = "__all__";

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const latestCommitDate = (commits: any[]) => {
  let latest = 0;
  for (const commit of commits) {
    const time = new Date(commit.date).getTime();
    if (time > latest) latest = time;
  }
  return latest;
};

const commitsSince = (commits: any[], since: number) =>
  commits.reduce((count, commit) => count + (new Date(commit.date).getTime() >= since ? 1 : 0), 0);

type SortKey = "name" | "commits" | "recent" | "contributors" | "files" | "changes" | "last";

type Props = {
  /** Projetos abertos nas abas (para montar dashboards rapidamente). */
  openRepos: Repo[];
  /** Abre o projeto numa aba. */
  onOpenProject: (path: string) => void;
};

function Panel(props: { loading?: boolean; class?: string; children: any }) {
  return (
    <div class={`container-branch-list relative ${props.class || ""}`}>
      {props.children}
      <Show when={props.loading}>
        <div class="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-gray-900/35 backdrop-blur-[1px]">
          <i class="fa-solid fa-spinner animate-spin text-xl text-blue-400"></i>
        </div>
      </Show>
    </div>
  );
}

function StatTile(props: { label: string; value: string | number; icon: string; iconClass: string; loading?: boolean }) {
  return (
    <Panel loading={props.loading} class="!flex-row items-center gap-4 !space-y-0 px-4 py-3">
      <span class={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg ${props.iconClass}`}>
        <i class={props.icon}></i>
      </span>
      <div class="min-w-0">
        <div class="truncate text-[11px] uppercase tracking-wide opacity-60">{props.label}</div>
        <div class="text-3xl font-bold leading-tight">{props.value}</div>
      </div>
    </Panel>
  );
}

export default function MultiDashboard(props: Props) {
  const { t, locale } = useApp();
  const md = () => t("multi_dashboard");

  const [dashboards, setDashboards] = createSignal<MultiDashboardConfig[]>([]);
  const [activeId, setActiveId] = createSignal<string | null>(null);
  const [loaded, setLoaded] = createSignal(false);
  const [projectData, setProjectData] = createSignal<Record<string, MultiDashboardProjectData>>({});
  const [excluded, setExcluded] = createSignal<string[]>([]);
  const [sortKey, setSortKey] = createSignal<SortKey>("commits");
  const [sortAsc, setSortAsc] = createSignal(false);

  const [editorOpen, setEditorOpen] = createSignal(false);
  const [editing, setEditing] = createSignal<MultiDashboardConfig | null>(null);
  const [toDelete, setToDelete] = createSignal<MultiDashboardConfig | null>(null);

  const [modalCommits, setModalCommits] = createSignal<any[] | null>(null);
  /** Colaborador com o perfil aberto e o projeto usado para buscar os commits dele. */
  const [profileUser, setProfileUser] = createSignal<{ name: string; email: string; projects: string[] } | null>(null);
  const [profileProject, setProfileProject] = createSignal<string | null>(null);
  const [selectedCommit, setSelectedCommit] = createSignal<{ details: any; projectPath: string; projectName: string; branch?: string } | null>(null);

  onMount(async () => {
    try {
      const [saved, savedActive] = await Promise.all([
        loadMultiDashboards(),
        loadActiveMultiDashboard().catch(() => null),
      ]);
      setDashboards(saved);
      setActiveId(saved.some(d => d.id === savedActive) ? savedActive : saved[0]?.id ?? null);
    } catch (error) {
      console.warn("Não foi possível carregar os dashboards salvos", error);
    } finally {
      setLoaded(true);
    }
  });

  const persist = (next: MultiDashboardConfig[]) => {
    setDashboards(next);
    void saveMultiDashboards(next).catch(error => notify.error(t("common").error, String(error)));
  };

  const selectDashboard = (id: string | null) => {
    setActiveId(id);
    void saveActiveMultiDashboard(id).catch(() => undefined);
  };

  const activeDashboard = createMemo(() => dashboards().find(d => d.id === activeId()) ?? null);

  // ── Carregamento dos dados ────────────────────────────────────────────────
  const setProject = (data: MultiDashboardProjectData) =>
    setProjectData(prev => ({ ...prev, [normalizeProjectPath(data.path)]: data }));

  const loadDashboardData = (force = false) => {
    const dashboard = activeDashboard();
    if (!dashboard) return;

    for (const projectPath of dashboard.projects) {
      const branch = branchForProject(dashboard, projectPath);
      const cached = getCachedProjectData(projectPath, branch);
      const previous = projectData()[normalizeProjectPath(projectPath)];
      // Mantém os dados antigos na tela (com spinner) enquanto recarrega.
      setProject({ ...(cached ?? previous ?? emptyProjectData(projectPath)), path: projectPath, status: "loading" });
      void loadProjectData(projectPath, force, branch).then(data => {
        // Ignora respostas de uma branch que já foi trocada enquanto carregava.
        if (branchForProject(activeDashboard(), projectPath) === branch) setProject(data);
      });
    }
  };

  // Recarrega quando troca de dashboard ou quando os projetos/branches mudam.
  createEffect(on(
    () => {
      const dashboard = activeDashboard();
      return dashboard ? `${dashboard.id}|${dashboard.projects.join("|")}|${JSON.stringify(dashboard.branches ?? {})}` : null;
    },
    (key, previousKey) => {
      if (!key) return;
      if (previousKey?.split("|")[0] !== key.split("|")[0]) setExcluded([]);
      loadDashboardData(false);
    },
  ));

  const projects = createMemo(() => {
    const dashboard = activeDashboard();
    if (!dashboard) return [];
    const data = projectData();
    return dashboard.projects.map((projectPath, index) => ({
      ...(data[normalizeProjectPath(projectPath)] ?? emptyProjectData(projectPath)),
      color: colorFor(index),
    }));
  });

  const isExcluded = (projectPath: string) => excluded().includes(normalizeProjectPath(projectPath));
  const toggleExcluded = (projectPath: string) => {
    const key = normalizeProjectPath(projectPath);
    setExcluded(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  };

  /** Projetos que entram nos números agregados e gráficos. */
  const included = createMemo(() => projects().filter(project => !isExcluded(project.path)));
  const anyLoading = createMemo(() => included().some(project => project.status === "loading"));

  const mergedCommits = createMemo(() =>
    included()
      .flatMap(project => project.commits)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
  );
  const mergedFiles = createMemo(() => included().flatMap(project => project.files));

  const thirtyDaysAgo = () => Date.now() - 30 * DAY_MS;

  const contributors = createMemo(() => {
    const stats = new Map<string, { name: string; email: string; count: number; projects: Set<string> }>();
    for (const project of included()) {
      for (const commit of project.commits) {
        if (!commit.email || commit.email.includes("noreply.github.com")) continue;
        const key = commit.email.toLowerCase();
        let entry = stats.get(key);
        if (!entry) {
          entry = { name: commit.author, email: commit.email, count: 0, projects: new Set() };
          stats.set(key, entry);
        }
        entry.count++;
        entry.projects.add(project.path);
      }
    }
    return [...stats.values()].sort((a, b) => b.count - a.count);
  });

  const totals = createMemo(() => {
    const list = included();
    return {
      commits: list.reduce((sum, p) => sum + p.commits.length, 0),
      capped: list.some(p => p.commitsCapped),
      recent: commitsSince(mergedCommits(), thirtyDaysAgo()),
      branches: list.reduce((sum, p) => sum + p.branchesCount, 0),
      files: list.reduce((sum, p) => sum + p.files.length, 0),
      changes: list.reduce((sum, p) => sum + p.localChangesCount, 0),
    };
  });

  // ── Tabela comparativa ───────────────────────────────────────────────────
  const rows = createMemo(() => {
    const since = thirtyDaysAgo();
    const list = projects().map(project => {
      const emails = new Set<string>();
      for (const commit of project.commits) {
        if (commit.email && !commit.email.includes("noreply.github.com")) emails.add(commit.email.toLowerCase());
      }
      return {
        project,
        commits: project.commits.length,
        recent: commitsSince(project.commits, since),
        contributors: emails.size,
        files: project.files.length,
        changes: project.localChangesCount,
        last: latestCommitDate(project.commits),
      };
    });

    const key = sortKey();
    const direction = sortAsc() ? 1 : -1;
    return list.sort((a, b) => {
      if (key === "name") return a.project.name.localeCompare(b.project.name) * direction;
      return ((a[key] as number) - (b[key] as number)) * direction;
    });
  });

  const maxCommits = createMemo(() => Math.max(1, ...rows().map(row => row.commits)));
  const maxRecent = createMemo(() => Math.max(1, ...rows().map(row => row.recent)));

  const sortBy = (key: SortKey) => {
    if (sortKey() === key) setSortAsc(!sortAsc());
    else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  };

  const SortHeader = (headerProps: { key: SortKey; label: string; class?: string }) => (
    <th class={`cursor-pointer select-none pb-2 hover:text-blue-400 ${headerProps.class || ""}`} onClick={() => sortBy(headerProps.key)}>
      {headerProps.label}
      <Show when={sortKey() === headerProps.key}>
        <i class={`fa-solid ${sortAsc() ? "fa-arrow-up" : "fa-arrow-down"} ml-1 text-[9px]`}></i>
      </Show>
    </th>
  );

  // ── CRUD de dashboards ──────────────────────────────────────────────────
  const openCreate = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = (dashboard: MultiDashboardConfig) => {
    setEditing(dashboard);
    setEditorOpen(true);
  };

  const handleSave = (data: { name: string; projects: string[]; branches: Record<string, string> }) => {
    const current = editing();
    const now = Date.now();
    if (current) {
      persist(dashboards().map(d => d.id === current.id ? { ...d, ...data, updatedAt: now } : d));
    } else {
      const created: MultiDashboardConfig = { id: newId(), ...data, createdAt: now, updatedAt: now };
      persist([...dashboards(), created]);
      selectDashboard(created.id);
    }
    setEditorOpen(false);
  };

  const createFromOpenTabs = () => {
    const now = Date.now();
    const created: MultiDashboardConfig = {
      id: newId(),
      name: md().default_name,
      projects: props.openRepos.map(repo => repo.path),
      createdAt: now,
      updatedAt: now,
    };
    persist([...dashboards(), created]);
    selectDashboard(created.id);
  };

  const duplicate = (dashboard: MultiDashboardConfig) => {
    const now = Date.now();
    const copy: MultiDashboardConfig = {
      ...dashboard,
      id: newId(),
      name: `${dashboard.name} (${md().copy})`,
      createdAt: now,
      updatedAt: now,
    };
    persist([...dashboards(), copy]);
    selectDashboard(copy.id);
  };

  const confirmDelete = () => {
    const target = toDelete();
    if (!target) return;
    const next = dashboards().filter(d => d.id !== target.id);
    persist(next);
    if (activeId() === target.id) selectDashboard(next[0]?.id ?? null);
    setToDelete(null);
  };

  const removeProject = (projectPath: string) => {
    const dashboard = activeDashboard();
    if (!dashboard) return;
    const key = normalizeProjectPath(projectPath);
    persist(dashboards().map(d => {
      if (d.id !== dashboard.id) return d;
      const { [key]: _removed, ...branches } = d.branches ?? {};
      return { ...d, projects: d.projects.filter(p => normalizeProjectPath(p) !== key), branches, updatedAt: Date.now() };
    }));
  };

  /** Troca a branch lida de um projeto no dashboard atual (não faz checkout). */
  const setProjectBranch = (projectPath: string, branch: string | undefined) => {
    const dashboard = activeDashboard();
    if (!dashboard) return;
    const key = normalizeProjectPath(projectPath);
    persist(dashboards().map(d => {
      if (d.id !== dashboard.id) return d;
      const branches = { ...(d.branches ?? {}) };
      if (branch) branches[key] = branch;
      else delete branches[key];
      return { ...d, branches, updatedAt: Date.now() };
    }));
  };

  // ── Commits (modais) ─────────────────────────────────────────────────────
  const openCommitDetails = async (commit: any) => {
    const projectPath = commit._projectPath;
    if (!projectPath) return;
    try {
      const details = await getCommitDetails(projectPath, commit.hash);
      const project = projects().find(p => p.path === projectPath);
      setSelectedCommit({
        details: { ...details, _ts: Date.now() },
        projectPath,
        projectName: project?.name ?? commit._projectName ?? projectPath,
        branch: project?.branch,
      });
    } catch (error) {
      notify.error(t("error").load_commits, String(error));
    }
  };

  const selectedCommitRepo = (): Repo => {
    const current = selectedCommit()!;
    return { path: current.projectPath, name: current.projectName, branches: [], activeBranch: current.branch };
  };

  /** Abre o perfil no projeto em que a pessoa mais commitou. */
  const openProfile = (contributor: { name: string; email: string; projects: Set<string> }) => {
    const ranked = projects()
      .filter(project => contributor.projects.has(project.path))
      .map(project => ({
        path: project.path,
        count: project.commits.filter(c => c.email?.toLowerCase() === contributor.email.toLowerCase()).length,
      }))
      .sort((a, b) => b.count - a.count)
      .map(item => item.path);
    if (!ranked.length) return;
    setProfileUser({ name: contributor.name, email: contributor.email, projects: ranked });
    // Com mais de um projeto, abre direto na visão "Todos".
    setProfileProject(ranked.length > 1 ? ALL_PROJECTS : ranked[0]);
  };

  const closeProfile = () => {
    setProfileUser(null);
    setProfileProject(null);
  };

  const repoFor = (projectPath: string): Repo => {
    const project = projects().find(p => p.path === projectPath);
    return { path: projectPath, name: project?.name ?? projectPath, branches: [], activeBranch: project?.branch };
  };

  const profileRepo = (): Repo => {
    const selected = profileProject();
    return repoFor(selected && selected !== ALL_PROJECTS ? selected : profileUser()?.projects[0] ?? "");
  };

  /** Projetos da pessoa para a visão "Todos" do perfil. */
  const profileSources = (): UserProfileSource[] | undefined => {
    if (profileProject() !== ALL_PROJECTS) return undefined;
    return projects()
      .filter(project => profileUser()?.projects.includes(project.path))
      .map(project => ({ repo: repoFor(project.path), branch: project.branch || "", color: project.color }));
  };

  /** Marca os commits com a cor do projeto antes de abrir a lista. */
  const showCommitsModal = (commits: any[]) => {
    const colors = new Map(projects().map(project => [project.path, project.color]));
    setModalCommits(commits.map(commit => ({ ...commit, _projectColor: colors.get(commit._projectPath) })));
  };

  const isOpenInTab = (projectPath: string) =>
    props.openRepos.some(repo => normalizeProjectPath(repo.path) === normalizeProjectPath(projectPath));

  return (
    <div class="mr-1 flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden bg-gray-200 pt-2 dark:bg-gray-900">
      {/* Lista de dashboards (mesmo padrão da lista lateral de alterações locais) */}
      <div class="container-branch-list mb-2 w-64 shrink-0 overflow-hidden px-0 py-3">
        <div class="mb-1 flex items-center border-y border-gray-300 bg-gray-100 px-4 py-1 dark:border-gray-700 dark:bg-gray-800">
          <b>{md().dashboards}</b>
          <button
            class="ml-auto rounded-lg bg-blue-500 px-3 py-1 text-sm text-white hover:bg-blue-600"
            title={md().new_dashboard}
            onClick={openCreate}
          >
            <i class="fa-solid fa-plus"></i>
          </button>
        </div>
        <div class="flex-1 space-y-1 overflow-y-auto px-2">
          <For each={dashboards()} fallback={
            <Show when={loaded()}>
              <p class="px-2 py-4 text-center text-xs text-gray-400">{md().empty_list}</p>
            </Show>
          }>
            {(dashboard) => (
              <div
                class={`group flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 transition-colors ${
                  activeId() === dashboard.id
                    ? "bg-blue-500/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200"
                    : "text-gray-700 hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-gray-700/60"
                }`}
                onClick={() => selectDashboard(dashboard.id)}
              >
                <i class={`fa-solid fa-chart-column text-sm ${activeId() === dashboard.id ? "text-blue-500" : "text-gray-400"}`}></i>
                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm font-semibold">{dashboard.name}</div>
                  <div class="text-[11px] text-gray-500 dark:text-gray-400">{dashboard.projects.length} {md().projects}</div>
                </div>
                <div class="flex items-center opacity-0 transition-opacity group-hover:opacity-100">
                  <button class="p-1 text-gray-400 hover:text-blue-500" title={t("common").edit} onClick={e => { e.stopPropagation(); openEdit(dashboard); }}>
                    <i class="fa-solid fa-pen text-[11px]"></i>
                  </button>
                  <button class="p-1 text-gray-400 hover:text-blue-500" title={md().duplicate} onClick={e => { e.stopPropagation(); duplicate(dashboard); }}>
                    <i class="fa-regular fa-copy text-[11px]"></i>
                  </button>
                  <button class="p-1 text-gray-400 hover:text-red-500" title={t("common").delete} onClick={e => { e.stopPropagation(); setToDelete(dashboard); }}>
                    <i class="fa-solid fa-trash text-[11px]"></i>
                  </button>
                </div>
              </div>
            )}
          </For>
        </div>
      </div>

      {/* Conteúdo */}
      <main class="min-w-0 flex-1 overflow-y-auto pb-2 pr-1 dark:text-white">
        <Show when={activeDashboard()} fallback={
          <Show when={loaded()}>
            <div class="flex h-full items-center justify-center">
              <div class="w-full max-w-md rounded-2xl border border-gray-300 bg-white p-8 text-center shadow-xl dark:border-gray-700 dark:bg-gray-800">
                <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/15 text-2xl text-blue-500">
                  <i class="fa-solid fa-chart-column"></i>
                </div>
                <h2 class="text-lg font-bold">{dashboards().length ? md().select_dashboard : md().empty_title}</h2>
                <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">{md().empty_desc}</p>
                <div class="mt-6 flex flex-col gap-2">
                  <button class="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-500" onClick={openCreate}>
                    <i class="fa-solid fa-plus mr-2"></i>{md().new_dashboard}
                  </button>
                  <Show when={props.openRepos.length > 1}>
                    <button class="rounded-lg bg-gray-100 px-4 py-2.5 text-sm font-bold text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600" onClick={createFromOpenTabs}>
                      <i class="fa-solid fa-layer-group mr-2"></i>{md().create_from_open} ({props.openRepos.length})
                    </button>
                  </Show>
                </div>
              </div>
            </div>
          </Show>
        }>
          {(dashboard) => (
            <div class="flex flex-col gap-4">
              {/* Cabeçalho */}
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0">
                  <h1 class="truncate text-2xl font-black tracking-tight">{dashboard().name}</h1>
                  <p class="text-xs text-gray-500 dark:text-gray-400">
                    {included().length} {t("common").of} {projects().length} {md().projects_in_charts} · {md().branch_note}
                  </p>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    class="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-bold text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-60 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                    onClick={() => loadDashboardData(true)}
                    disabled={anyLoading()}
                  >
                    <i class={`fa-solid fa-rotate ${anyLoading() ? "animate-spin" : ""}`}></i>{md().refresh}
                  </button>
                  <button
                    class="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-500"
                    onClick={() => openEdit(dashboard())}
                  >
                    <i class="fa-solid fa-sliders"></i>{md().edit_projects}
                  </button>
                </div>
              </div>

              {/* Chips de projetos (clique liga/desliga dos gráficos) */}
              <div class="flex flex-wrap gap-2">
                <For each={projects()}>
                  {(project) => (
                    <button
                      class={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-all ${
                        isExcluded(project.path)
                          ? "border-gray-300 bg-transparent text-gray-400 line-through opacity-60 dark:border-gray-700"
                          : "border-gray-300 bg-white text-gray-800 shadow-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                      }`}
                      title={`${project.path}\n${md().toggle_hint}`}
                      onClick={() => toggleExcluded(project.path)}
                    >
                      <span class="h-2.5 w-2.5 rounded-full" style={{ background: project.color }}></span>
                      {project.name}
                      <Show when={project.status === "loading"}>
                        <i class="fa-solid fa-circle-notch animate-spin text-[10px] text-blue-400"></i>
                      </Show>
                      <Show when={project.status === "error"}>
                        <i class="fa-solid fa-triangle-exclamation text-[10px] text-red-500" title={project.error}></i>
                      </Show>
                    </button>
                  )}
                </For>
              </div>

              {/* Totais */}
              <div class="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
                <StatTile loading={anyLoading()} label={t("dashboard").total_commits} value={`${totals().commits.toLocaleString()}${totals().capped ? "+" : ""}`} icon="fa-solid fa-code-commit" iconClass="bg-green-500/15 text-green-500" />
                <StatTile loading={anyLoading()} label={md().commits_30d} value={totals().recent.toLocaleString()} icon="fa-solid fa-bolt" iconClass="bg-yellow-500/15 text-yellow-500" />
                <StatTile loading={anyLoading()} label={t("dashboard").contributors} value={contributors().length} icon="fa-solid fa-users" iconClass="bg-indigo-500/15 text-indigo-400" />
                <StatTile loading={anyLoading()} label={t("dashboard").total_branches} value={totals().branches} icon="fa-solid fa-code-branch" iconClass="bg-blue-500/15 text-blue-400" />
                <StatTile loading={anyLoading()} label={t("dashboard").total_files} value={totals().files.toLocaleString()} icon="fa-regular fa-file-lines" iconClass="bg-cyan-500/15 text-cyan-400" />
                <StatTile loading={anyLoading()} label={md().local_changes} value={totals().changes} icon="fa-solid fa-pen-to-square" iconClass="bg-orange-500/15 text-orange-400" />
              </div>

              {/* Comparativo por projeto */}
              <Panel>
                <h4 class="mb-1 flex items-center gap-2 font-bold">
                  <i class="fa-solid fa-table-list text-blue-400"></i>{md().comparison}
                </h4>
                <div class="overflow-x-auto rounded-lg border border-gray-300 dark:border-gray-700">
                  <table class="w-full text-left text-xs">
                    <thead class="bg-white text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                      <tr class="border-b border-gray-200 dark:border-gray-700 [&>th]:px-3 [&>th]:pt-2">
                        <SortHeader key="name" label={md().project} />
                        <th class="pb-2">{md().branch}</th>
                        <SortHeader key="commits" label={t("commits").commits} class="w-[18%]" />
                        <SortHeader key="recent" label={md().commits_30d} class="w-[14%]" />
                        <SortHeader key="contributors" label={t("dashboard").contributors} class="text-right" />
                        <SortHeader key="files" label={t("dashboard").total_files} class="text-right" />
                        <SortHeader key="changes" label={md().local_changes} class="text-right" />
                        <SortHeader key="last" label={md().last_commit} class="text-right" />
                        <th class="pb-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={rows()}>
                        {(row) => (
                          <tr class={`border-b border-gray-100 last:border-0 dark:border-gray-800 [&>td]:px-3 [&>td]:py-2 ${isExcluded(row.project.path) ? "opacity-40" : ""}`}>
                            <td>
                              <div class="flex items-center gap-2">
                                <span class="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: row.project.color }}></span>
                                <div class="min-w-0">
                                  <div class="truncate font-semibold">{row.project.name}</div>
                                  <div class="max-w-[220px] truncate text-[10px] text-gray-500" title={row.project.path}>{row.project.path}</div>
                                </div>
                                <Show when={row.project.status === "loading"}>
                                  <i class="fa-solid fa-circle-notch animate-spin text-[10px] text-blue-400"></i>
                                </Show>
                              </div>
                            </td>
                            <td>
                              <div class="flex items-center gap-1.5">
                                <ProjectBranchSelect
                                  class="max-w-[220px]"
                                  path={row.project.path}
                                  currentHint={row.project.currentBranch}
                                  value={branchForProject(activeDashboard(), row.project.path)}
                                  onChange={branch => setProjectBranch(row.project.path, branch)}
                                />
                                <Show when={row.project.status === "error"}>
                                  <i class="fa-solid fa-triangle-exclamation text-red-500" title={`${md().load_error}: ${row.project.error ?? ""}`}></i>
                                </Show>
                                <Show when={row.project.ahead > 0}>
                                  <span class="text-[10px] text-green-500" title="ahead">↑{row.project.ahead}</span>
                                </Show>
                                <Show when={row.project.behind > 0}>
                                  <span class="text-[10px] text-orange-400" title="behind">↓{row.project.behind}</span>
                                </Show>
                              </div>
                            </td>
                            <td>
                              <div class="flex items-center gap-2">
                                <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                                  <div class="h-full rounded-full" style={{ width: `${(row.commits / maxCommits()) * 100}%`, background: row.project.color }}></div>
                                </div>
                                <span class="w-12 text-right font-mono">{row.commits}{row.project.commitsCapped ? "+" : ""}</span>
                              </div>
                            </td>
                            <td>
                              <div class="flex items-center gap-2">
                                <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                                  <div class="h-full rounded-full opacity-80" style={{ width: `${(row.recent / maxRecent()) * 100}%`, background: row.project.color }}></div>
                                </div>
                                <span class="w-8 text-right font-mono">{row.recent}</span>
                              </div>
                            </td>
                            <td class="text-right font-mono">{row.contributors}</td>
                            <td class="text-right font-mono">{row.files.toLocaleString()}</td>
                            <td class="text-right font-mono">
                              <Show when={row.changes > 0} fallback={<span class="text-gray-500">0</span>}>
                                <span class="text-orange-400"><i class="fa-solid fa-circle mr-1 text-[6px] align-middle"></i>{row.changes}</span>
                              </Show>
                            </td>
                            <td class="whitespace-nowrap text-right text-gray-500 dark:text-gray-400">
                              {row.last ? getRelativeTime(new Date(row.last).toISOString(), t, locale()) : "—"}
                            </td>
                            <td class="whitespace-nowrap text-right">
                              <button
                                class="rounded-md px-2 py-1 text-[11px] font-bold text-blue-500 hover:bg-blue-500/10"
                                title={isOpenInTab(row.project.path) ? md().go_to_project : md().open_project}
                                onClick={() => props.onOpenProject(row.project.path)}
                              >
                                <i class="fa-solid fa-arrow-up-right-from-square"></i>
                              </button>
                              <button
                                class="rounded-md px-2 py-1 text-[11px] text-gray-400 hover:bg-red-500/10 hover:text-red-500"
                                title={md().remove_from_dashboard}
                                onClick={() => removeProject(row.project.path)}
                              >
                                <i class="fa-solid fa-xmark"></i>
                              </button>
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Panel>

              {/* Gráficos agregados */}
              <div class="grid grid-cols-1 gap-4 xl:grid-cols-3">
                <Panel loading={anyLoading()} class="h-[300px] xl:col-span-2">
                  <ContributionGraph commits={mergedCommits()} openCommits={showCommitsModal} />
                </Panel>
                <Panel loading={anyLoading()} class="h-[300px]">
                  <h4 class="mb-0 flex items-center gap-2 font-bold">
                    <i class="fa-solid fa-trophy text-yellow-500"></i>{t("dashboard").top_contributors}
                  </h4>
                  <div class="flex-1 overflow-auto rounded-lg border border-gray-300 dark:border-gray-700">
                    <table class="table-striped w-full text-left text-xs">
                      <tbody>
                        <For each={contributors().slice(0, 100)}>
                          {(contributor, i) => (
                            <tr
                              class="cursor-pointer border-b border-gray-100 last:border-0 hover:bg-blue-500/10 dark:border-gray-800"
                              onClick={() => openProfile(contributor)}
                            >
                              <td class="w-6 py-2 pl-2 font-mono text-[10px] text-gray-500">{i() + 1}</td>
                              <td class="py-2">
                                <div class="flex items-center gap-2">
                                  <img src={getGravatarUrl(contributor.email || "", 80)} alt={contributor.name} class="h-5 w-5 rounded-full" />
                                  <span class="truncate font-medium">{formatContributorName(contributor.name)}</span>
                                </div>
                              </td>
                              <td class="py-2">
                                <div class="flex gap-0.5">
                                  <For each={projects().filter(p => contributor.projects.has(p.path))}>
                                    {(project) => <span class="h-2 w-2 rounded-full" style={{ background: project.color }} title={project.name}></span>}
                                  </For>
                                </div>
                              </td>
                              <td class="py-2 pr-2 text-right font-mono">{contributor.count}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </Panel>

                <Panel loading={anyLoading()} class="h-[300px] xl:col-span-2">
                  <ActivityChart commits={mergedCommits()} openCommits={showCommitsModal} />
                </Panel>
                <Panel loading={anyLoading()} class="h-[300px]">
                  <HourlyActivityChart commits={mergedCommits()} />
                </Panel>

                <Panel loading={anyLoading()} class="h-[300px]">
                  <CommitTypeDistribution commits={mergedCommits()} />
                </Panel>
                <Panel loading={anyLoading()} class="h-[300px]">
                  <LanguageBar files={mergedFiles()} />
                </Panel>
                <Panel loading={anyLoading()} class="h-[300px]">
                  <ProjectCommitsDonut projects={included()} openCommits={showCommitsModal} />
                </Panel>
              </div>
            </div>
          )}
        </Show>
      </main>

      <MultiDashboardEditor
        open={editorOpen()}
        initial={editing()}
        openRepos={props.openRepos}
        onClose={() => setEditorOpen(false)}
        onSave={handleSave}
      />

      <ConfirmModal
        isOpen={!!toDelete()}
        title={t("common").confirm_remove}
        message={`${md().delete_confirm} "${toDelete()?.name ?? ""}"`}
        isDanger
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />

      <Show when={modalCommits()}>
        <Dialog
          open={!!modalCommits()}
          onClose={() => setModalCommits(null)}
          title={t("file").changes_history}
          icon="fa-solid fa-clock-rotate-left"
          iconColor="text-blue-600 dark:text-blue-300"
          width="550px"
          bodyClass="p-0"
        >
          <CommitsModalList commits={modalCommits()!} onSelectCommit={commit => void openCommitDetails(commit)} />
        </Dialog>
      </Show>

      <Show when={profileUser()}>
        <Dialog
          open={!!profileUser()}
          onClose={closeProfile}
          title={t("auth").user_profile}
          icon="fa-solid fa-user"
          iconColor="text-indigo-600 dark:text-indigo-300"
          width="90vw"
        >
          {/* Perfil é por repositório: escolhe de qual projeto mostrar os commits */}
          <Show when={profileUser()!.projects.length > 1}>
            <div class="mb-2 flex flex-wrap items-center gap-2 px-2">
              <span class="text-[11px] font-bold uppercase tracking-widest text-gray-500">{md().project}:</span>
              <button
                class={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  profileProject() === ALL_PROJECTS
                    ? "border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-200"
                    : "border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                }`}
                onClick={() => setProfileProject(ALL_PROJECTS)}
              >
                <i class="fa-solid fa-layer-group text-[10px]"></i>
                {md().all_projects} ({profileUser()!.projects.length})
              </button>
              <span class="h-4 w-px bg-gray-300 dark:bg-gray-600"></span>
              <For each={projects().filter(p => profileUser()!.projects.includes(p.path))}>
                {(project) => (
                  <button
                    class={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      profileProject() === project.path
                        ? "border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-200"
                        : "border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                    }`}
                    onClick={() => setProfileProject(project.path)}
                  >
                    <span class="h-2.5 w-2.5 rounded-full" style={{ background: project.color }}></span>
                    {project.name}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={profileProject()} keyed>
            {(_projectPath) => (
              <UserProfileDialog
                sources={profileSources()}
                repo={profileRepo()}
                branch={profileRepo().activeBranch || ""}
                email={profileUser()!.email}
                fallbackName={formatContributorName(profileUser()!.name) || "Usuário Desconhecido"}
                open={!!profileUser()}
                onClose={closeProfile}
              />
            )}
          </Show>
        </Dialog>
      </Show>

      <Show when={selectedCommit()}>
        <Dialog
          open={!!selectedCommit()}
          onClose={() => setSelectedCommit(null)}
          title={`${t("commits").details} · ${selectedCommit()!.projectName}`}
          icon="fa-solid fa-code-commit"
          iconColor="text-purple-600 dark:text-purple-300"
          panelClass="-translate-y-2"
          bodyClass="h-full p-0"
          width="calc(100vw - 40px)"
          height="calc(100vh - 150px)"
        >
          <CommitDetailsModal
            commit={selectedCommit()!.details}
            repo={selectedCommitRepo()}
            branch={selectedCommit()!.branch}
            openParent={true}
            selectCommit={hash => void openCommitDetails({ hash, _projectPath: selectedCommit()!.projectPath })}
          />
        </Dialog>
      </Show>
    </div>
  );
}
