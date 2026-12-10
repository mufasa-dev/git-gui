import { createEffect, createMemo, createSignal, For, on, Show, untrack } from "solid-js";
import { open } from "@tauri-apps/plugin-dialog";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { Repo } from "../../models/Repo.model";
import { MultiDashboardConfig } from "../../models/MultiDashboard.model";
import { validateRepo } from "../../services/gitService";
import { normalizeProjectPath, projectNameFromPath } from "../../services/multiDashboardService";
import { notify } from "../../utils/notifications";
import ProjectBranchSelect from "./ProjectBranchSelect";

type Props = {
  open: boolean;
  /** Dashboard em edição; `null` cria um novo. */
  initial: MultiDashboardConfig | null;
  /** Projetos abertos nas abas (sugestões rápidas). */
  openRepos: Repo[];
  onClose: () => void;
  onSave: (data: { name: string; projects: string[]; branches: Record<string, string> }) => void;
};

export default function MultiDashboardEditor(props: Props) {
  const { t } = useApp();
  const md = () => t("multi_dashboard");

  const [name, setName] = createSignal("");
  const [selected, setSelected] = createSignal<string[]>([]);
  /** Branch escolhida por projeto (chave = caminho normalizado). */
  const [branches, setBranches] = createSignal<Record<string, string>>({});
  const [adding, setAdding] = createSignal(false);

  // Reinicia o formulário sempre que o diálogo abre. O resto fica em `untrack`
  // para que o polling das abas (que recria a lista de repos) não apague a seleção.
  createEffect(on(() => props.open, isOpen => {
    if (!isOpen) return;
    untrack(() => {
      setName(props.initial?.name ?? "");
      setSelected(props.initial?.projects ?? props.openRepos.map(repo => repo.path));
      setBranches({ ...(props.initial?.branches ?? {}) });
    });
  }));

  const isSelected = (repoPath: string) =>
    selected().some(path => normalizeProjectPath(path) === normalizeProjectPath(repoPath));

  const toggle = (repoPath: string) => {
    if (isSelected(repoPath)) {
      setSelected(prev => prev.filter(path => normalizeProjectPath(path) !== normalizeProjectPath(repoPath)));
    } else {
      setSelected(prev => [...prev, repoPath]);
    }
  };

  /** Projetos escolhidos que não estão abertos em nenhuma aba. */
  const otherProjects = createMemo(() => {
    const openKeys = new Set(props.openRepos.map(repo => normalizeProjectPath(repo.path)));
    return selected().filter(path => !openKeys.has(normalizeProjectPath(path)));
  });

  const allOpenSelected = () => props.openRepos.length > 0 && props.openRepos.every(repo => isSelected(repo.path));

  const toggleAllOpen = () => {
    if (allOpenSelected()) {
      const openKeys = new Set(props.openRepos.map(repo => normalizeProjectPath(repo.path)));
      setSelected(prev => prev.filter(path => !openKeys.has(normalizeProjectPath(path))));
    } else {
      setSelected(prev => [...prev, ...props.openRepos.map(repo => repo.path).filter(path => !isSelected(path))]);
    }
  };

  const addFolders = async () => {
    const picked = await open({ directory: true, multiple: true });
    const paths = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
    if (!paths.length) return;

    setAdding(true);
    try {
      for (const folder of paths) {
        if (isSelected(folder)) continue;
        try {
          await validateRepo(folder);
          setSelected(prev => [...prev, folder]);
        } catch {
          notify.error(md().invalid_repo, folder);
        }
      }
    } finally {
      setAdding(false);
    }
  };

  const branchOf = (repoPath: string) => branches()[normalizeProjectPath(repoPath)];
  const setBranchOf = (repoPath: string, branch: string | undefined) => {
    const key = normalizeProjectPath(repoPath);
    setBranches(prev => {
      const next = { ...prev };
      if (branch) next[key] = branch;
      else delete next[key];
      return next;
    });
  };

  const canSave = () => name().trim().length > 0 && selected().length > 0;

  const save = () => {
    if (!canSave()) return;
    // Guarda só as branches dos projetos que continuam selecionados.
    const keys = new Set(selected().map(normalizeProjectPath));
    const kept = Object.fromEntries(Object.entries(branches()).filter(([key]) => keys.has(key)));
    props.onSave({ name: name().trim(), projects: selected(), branches: kept });
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={props.initial ? md().edit_dashboard : md().new_dashboard}
      icon="fa-solid fa-chart-column"
      width="680px"
    >
      <div class="flex flex-col gap-5 text-sm dark:text-gray-200">
        <label class="flex flex-col gap-1.5">
          <span class="text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">{md().name_label}</span>
          <input
            type="text"
            class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
            placeholder={md().name_placeholder}
            value={name()}
            onInput={e => setName(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === "Enter") save(); }}
            autofocus
          />
        </label>

        {/* Projetos abertos nas abas */}
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">{md().open_projects}</span>
            <Show when={props.openRepos.length > 0}>
              <button class="text-xs text-blue-500 hover:underline" onClick={toggleAllOpen}>
                {allOpenSelected() ? t("common").deselect_all : t("common").select_all}
              </button>
            </Show>
          </div>
          <div class="max-h-48 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700">
            <For each={props.openRepos} fallback={
              <p class="p-3 text-xs italic text-gray-500">{md().no_open_projects}</p>
            }>
              {(repo) => (
                <label class="flex cursor-pointer items-center gap-3 border-b border-gray-100 px-3 py-2 last:border-0 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-700/40">
                  <input type="checkbox" class="h-4 w-4 accent-blue-500" checked={isSelected(repo.path)} onChange={() => toggle(repo.path)} />
                  <i class="fa-solid fa-code-branch text-xs text-blue-400"></i>
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-medium">{repo.name}</div>
                    <div class="truncate text-[11px] text-gray-500" title={repo.path}>{repo.path}</div>
                  </div>
                  <Show when={isSelected(repo.path)}>
                    {/* preventDefault: clicar no seletor não deve marcar/desmarcar o checkbox do label */}
                    <div class="w-44 shrink-0" onClick={e => e.preventDefault()}>
                      <ProjectBranchSelect class="w-full" path={repo.path} currentHint={repo.activeBranch?.replace(/^\*\s*/, "")} value={branchOf(repo.path)} onChange={branch => setBranchOf(repo.path, branch)} />
                    </div>
                  </Show>
                </label>
              )}
            </For>
          </div>
        </div>

        {/* Projetos que não estão abertos */}
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">{md().other_projects}</span>
            <button
              class="flex items-center gap-1.5 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-700 transition-colors hover:bg-blue-600 hover:text-white disabled:opacity-50 dark:bg-gray-700 dark:text-gray-200"
              onClick={() => void addFolders()}
              disabled={adding()}
            >
              <i class={adding() ? "fa-solid fa-circle-notch animate-spin" : "fa-solid fa-folder-plus"}></i>
              {md().add_folder}
            </button>
          </div>
          <div class="max-h-40 overflow-y-auto rounded-lg border border-dashed border-gray-300 dark:border-gray-700">
            <For each={otherProjects()} fallback={
              <p class="p-3 text-xs italic text-gray-500">{md().no_other_projects}</p>
            }>
              {(projectPath) => (
                <div class="flex items-center gap-3 border-b border-gray-100 px-3 py-2 last:border-0 dark:border-gray-800">
                  <i class="fa-solid fa-folder text-xs text-amber-400"></i>
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-medium">{projectNameFromPath(projectPath)}</div>
                    <div class="truncate text-[11px] text-gray-500" title={projectPath}>{projectPath}</div>
                  </div>
                  <div class="w-44 shrink-0">
                    <ProjectBranchSelect class="w-full" path={projectPath} value={branchOf(projectPath)} onChange={branch => setBranchOf(projectPath, branch)} />
                  </div>
                  <button class="text-gray-400 transition-colors hover:text-red-500" title={t("common").delete} onClick={() => toggle(projectPath)}>
                    <i class="fa-solid fa-xmark"></i>
                  </button>
                </div>
              )}
            </For>
          </div>
        </div>

        <div class="flex items-center justify-between border-t border-gray-200 pt-4 dark:border-gray-700">
          <span class="text-xs text-gray-500">
            {selected().length} {md().projects_selected}
          </span>
          <div class="flex gap-2">
            <button class="rounded-lg px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-800 dark:hover:text-white" onClick={props.onClose}>
              {t("common").cancel}
            </button>
            <button
              class="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canSave()}
              onClick={save}
            >
              {t("common").save}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
