import { createResource, createSignal, For, Show } from "solid-js";
import { getMostModifiedFiles, getUserMostModifiedFiles } from "../../services/gitService";
import FileIcon from "../ui/FileIcon";
import { useApp } from "../../context/AppContext";
import { FileViewerDialog } from "../files/FileViewerDialog";
import { Repo } from "../../models/Repo.model";

interface Props {
  path: string;
  repo: Repo;
  branch: string;
  email?: string;
  selectCommit: (hash: string) => void
}

export default function HotspotsTable(props: Props) {
  const [openPath, setOpenPath] = createSignal<string | null>(null);
  const { t } = useApp();

  const [hotspots] = createResource(
    () => ({ path: props.path, branch: props.branch }),
    async (params) => {
      if (!params.path || !params.branch) return [];
      if (props.email) {
        return await getUserMostModifiedFiles(params.path, params.branch, props.email);
      }
      return await getMostModifiedFiles(params.path, params.branch);
    }
  );

  return (
    <div class="p-2 h-full flex flex-col overflow-hidden">
      <div class="flex items-center justify-between mb-4">
        <h3 class="font-bold text-black dark:text-white tracking-widest flex items-center gap-2">
          <i class="fa-solid fa-fire text-orange-500"></i>
          {t('dashboard').hotspots}
        </h3>
      </div>

      <Show when={!hotspots.loading} fallback={
        <div class="flex-1 flex items-center justify-center">
          <i class="fa-solid fa-spinner animate-spin text-orange-500 text-xl"></i>
        </div>
      }>
        <div class="flex-1 overflow-auto custom-scrollbar rounded-lg border border-gray-300 dark:border-gray-700">
          <table class="table-striped">
            <thead>
              <tr>
                <th class="text-[10px]">{t('file').file}</th>
                <th class="text-right text-[10px]">{t('file').updates}</th>
              </tr>
            </thead>
            <tbody>
              <For each={hotspots()} fallback={
                <tr>
                  <td colspan="2" class="text-center py-10 text-xs text-gray-500 italic">
                    {t('common').no_data}
                  </td>
                </tr>
              }>
                {(file) => (
                  <tr class="group cursor-pointer" onClick={() => setOpenPath(file.name)}>
                    <td class="max-w-[200px]">
                      <div class="flex flex-col">
                        <span class="truncate text-xs text-gray-900 dark:text-gray-200 font-mono group-hover:text-blue-400 transition-colors flex items-center gap-1">
                          <FileIcon fileName={file.name.split('/').pop()} /> {file.name.split('/').pop()}
                        </span>
                        <span class="text-[9px] text-gray-800 dark:text-gray-400 truncate">
                          {file.name.split('/').slice(0, -1).join('/') || './'}
                        </span>
                      </div>
                    </td>
                    <td class="text-right">
                      <div class="flex items-center justify-end gap-2">
                        <span class="text-xs font-bold text-orange-400 font-mono">
                          {file.count}
                        </span>
                        {/* Pequena barra visual de intensidade */}
                        <div class="w-12 h-1.5 bg-gray-300 dark:bg-gray-900 rounded-full overflow-hidden hidden sm:block">
                          <div
                            class="h-full bg-orange-500/50"
                            style={{
                              width: `${Math.min((file.count / (hotspots()?.[0]?.count || 1)) * 100, 100)}%`
                            }}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>

      <Show when={!hotspots.loading}>
        <div class="mt-3 text-[9px] text-gray-600 dark:text-gray-200 italic">
          * {t('dashboard').basead_activit_branch}
        </div>
      </Show>

      <FileViewerDialog
        path={openPath()}
        repo={props.repo}
        branch={props.branch}
        onClose={() => setOpenPath(null)}
        onSelectCommit={props.selectCommit}
      />
    </div>
  );
}
