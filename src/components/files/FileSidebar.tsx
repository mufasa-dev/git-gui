import { createMemo, For, JSX, Show } from "solid-js";
import { Repo } from "../../models/Repo.model";
import { SearchableSelect, SearchableSelectOption } from "../ui/SearchableSelect";
import { FolderTreeView } from "../ui/FolderTreeview";

interface FileSidebarProps {
  repo: Repo;
  selectedBranch: string;
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  filteredFiles: { path: string; status: string }[];
  loading?: boolean;
  showStatus?: boolean;
  selectedFilePath: string[];
  onBranchChange: (branch: string) => void;
  onFileClick: (path: string, isFile: boolean) => void;
  sidebarWidth: number;
  isResizing: boolean;
  setIsResizing: (resizing: boolean) => void;
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  searchPanel: JSX.Element;
  /** Menu de contexto da árvore (path "" = área vazia / raiz). Só é passado na branch atual. */
  onTreeContextMenu?: (event: MouseEvent, target: { path: string; isFolder: boolean }) => void;
  onTreeKeyDown?: (event: KeyboardEvent) => void;
  contextPath?: string | null;
  cutPaths?: string[];
  renamingPath?: string | null;
  onRename?: (path: string, newName: string) => void;
  onRenameCancel?: () => void;
  t: any;
}

export type SidebarMode = "files" | "search";

export function FileSidebar(props: FileSidebarProps) {
  const allBranchOptions = createMemo(() => {
    const options: SearchableSelectOption[] = [];

    if (props.repo.branches?.length > 0) {
      options.push({ value: 'header-local', label: props.t('git').local, disabled: true });
      props.repo.branches.forEach(b => options.push({ value: b.name, label: b.name }));
    }

    if ((props.repo.remoteBranches?.length ?? 0) > 0) {
      options.push({ value: 'header-remote', label: props.t('git').remote, disabled: true });
      props.repo.remoteBranches?.forEach(rb => options.push({ value: rb, label: rb }));
    }

    return options;
  });

  return (
    <>
      <div 
        class="flex flex-col border-r overflow-auto border-gray-300 pt-2 pb-2 pl-2 dark:border-gray-900 height-container"  
        style={{ width: `${props.sidebarWidth}px` }}
      >
        <div class="container-branch-list p-0 overflow-hidden h-full !space-y-0">
          <div class="shrink-0 px-3 pt-3 pb-2.5">
            <SearchableSelect 
              options={allBranchOptions()}
              initialValue={props.selectedBranch}
              placeholder={props.t('repository').search_branch + "..."}
              onSelect={props.onBranchChange}
              class="mb-3 w-full"
            />

            {/* Abas: Arquivos | Pesquisar */}
            <div class="relative grid grid-cols-2 rounded-lg bg-gray-200 p-0.5 text-xs dark:bg-gray-900/60" role="tablist">
              <span
                class="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-white shadow-sm transition-transform duration-200 ease-out dark:bg-gray-700"
                style={{ transform: props.mode === "search" ? "translateX(100%)" : "translateX(0)" }}
              />
              <For each={[
                { mode: "files" as const, icon: "fa-folder-tree", label: props.t('search').tab_files, hint: "" },
                { mode: "search" as const, icon: "fa-magnifying-glass", label: props.t('search').tab_search, hint: " (Ctrl+Shift+F)" },
              ]}>
                {(tab) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={props.mode === tab.mode}
                    title={tab.label + tab.hint}
                    class="relative z-10 flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium transition-colors"
                    classList={{
                      "text-gray-900 dark:text-white": props.mode === tab.mode,
                      "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200": props.mode !== tab.mode,
                    }}
                    onClick={() => props.onModeChange(tab.mode)}
                  >
                    <i class={`fa-solid ${tab.icon} text-[11px]`} classList={{ "text-blue-500": props.mode === tab.mode }} />
                    {tab.label}
                  </button>
                )}
              </For>
            </div>
          </div>

          <div class="shrink-0 px-3 pb-3 border-b border-gray-300 dark:border-gray-700" classList={{ hidden: props.mode !== "files" }}>
            <div class="relative">
              <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
              <input
                type="text"
                placeholder={props.t('file').search_files + '...'}
                class="w-full pl-8 pr-2 py-1 text-sm bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                value={props.searchTerm}
                onInput={(e) => props.setSearchTerm(e.currentTarget.value)}
              />
              <Show when={props.searchTerm}>
                <button 
                  class="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  onClick={() => props.setSearchTerm("")}
                >
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </Show>
            </div>
          </div>

          <div class="min-h-0 flex-1" classList={{ hidden: props.mode !== "search", flex: props.mode === "search", "flex-col": true }}>
            {props.searchPanel}
          </div>

          <div
            class="flex-1 overflow-auto outline-none"
            classList={{ hidden: props.mode !== "files" }}
            tabIndex={0}
            onKeyDown={(event) => props.onTreeKeyDown?.(event)}
            onContextMenu={(event) => {
              if (!props.onTreeContextMenu) return;
              event.preventDefault();
              props.onTreeContextMenu(event, { path: "", isFolder: true });
            }}
          >
            <Show when={props.loading}>
              <div class="flex flex-col gap-2.5 p-3" aria-hidden="true">
                <For each={[40, 56, 32, 48, 64, 36, 52, 44]}>
                  {(width, index) => (
                    <span
                      class="block h-3 rounded bg-gray-300/70 dark:bg-gray-700/70 animate-pulse"
                      style={{ width: `${width}%`, "margin-left": `${(index() % 3) * 12}px` }}
                    />
                  )}
                </For>
              </div>
            </Show>
            <FolderTreeView 
              items={props.filteredFiles} 
              selected={props.selectedFilePath} 
              staged={false} 
              defaultOpen={props.searchTerm.length > 1}
              showStatus={!!props.showStatus} 
              selectMode="single"
              contextPath={props.contextPath}
              cutPaths={props.cutPaths}
              renamingPath={props.renamingPath}
              onRename={props.onRename}
              onRenameCancel={props.onRenameCancel}
              onToggle={(path, _selected, isFile) => props.onFileClick(path, isFile)}
              onContextMenu={props.onTreeContextMenu
                ? (event, item) => props.onTreeContextMenu!(event, { path: item.path, isFolder: !!item.isFolder })
                : undefined}
            />        
          </div>
        </div>
      </div>
      <div class="resize-bar-vertical" onMouseDown={() => props.setIsResizing(true)} />
    </>
  );
}
