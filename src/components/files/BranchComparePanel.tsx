import { createMemo, createResource, createSignal, Show } from "solid-js";
import { getBranchFileDiff } from "../../services/gitService";
import DiffViewer from "../ui/DiffViewer";
import { SearchableSelect } from "../ui/SearchableSelect";

type Props = {
  repoPath: string;
  filePath: string;
  /** Branch que está sendo visualizada. */
  branch: string;
  /** Branches disponíveis para comparação. */
  branchOptions: string[];
  /** Branch sugerida para comparar (normalmente a branch atual do repositório). */
  defaultBase?: string;
  onClose: () => void;
  t: any;
};

/** Mostra o que muda neste arquivo de `base` para a branch visualizada. */
export function BranchComparePanel(props: Props) {
  const otherBranches = createMemo(() => props.branchOptions.filter((name) => name !== props.branch));
  const [base, setBase] = createSignal(
    props.defaultBase && props.defaultBase !== props.branch ? props.defaultBase : otherBranches()[0] ?? "",
  );

  const [diff] = createResource(
    () => (base() ? { base: base(), file: props.filePath, branch: props.branch } : null),
    ({ base, file, branch }) => getBranchFileDiff(props.repoPath, base, branch, file),
  );

  const hasNoDifferences = () => !diff.loading && !diff.error && diff() && !diff()!.diff && diff()!.isPreviewable !== false;
  const tooBig = () => !diff.loading && diff()?.isPreviewable === false;

  return (
    <div class="flex flex-col min-h-[320px] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-hidden">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-3 py-2">
        <i class="fa-solid fa-code-compare text-blue-500 text-xs"></i>
        <span class="text-sm text-gray-600 dark:text-gray-300">{props.t("file").compare_with}</span>
        <SearchableSelect
          options={otherBranches().map((name) => ({ value: name, label: name }))}
          initialValue={base()}
          placeholder={props.t("repository").search_branch + "..."}
          onSelect={setBase}
          class="w-64"
        />
        <span class="text-xs text-gray-500 dark:text-gray-400 truncate">
          {props.t("file").compare_direction}{" "}
          <span class="font-mono text-gray-700 dark:text-gray-200">{base()}</span>
          {" → "}
          <span class="font-mono text-gray-700 dark:text-gray-200">{props.branch}</span>
        </span>
        <button
          type="button"
          onClick={props.onClose}
          class="ml-auto rounded-lg px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700/70 transition-colors"
        >
          {props.t("file").close_compare}
        </button>
      </div>

      <div class="flex-1 min-h-0 overflow-auto">
        <Show when={!diff.loading} fallback={
          <div class="flex h-48 items-center justify-center gap-2 text-sm text-gray-400">
            <i class="fa-solid fa-circle-notch animate-spin"></i>{props.t("common").loading}
          </div>
        }>
          <Show when={!diff.error} fallback={
            <div class="p-8 text-center text-sm text-red-500">{String(diff.error)}</div>
          }>
            <Show when={!hasNoDifferences()} fallback={
              <div class="flex h-48 flex-col items-center justify-center gap-2 text-center">
                <i class="fa-solid fa-equals text-2xl text-gray-300 dark:text-gray-600"></i>
                <p class="text-sm text-gray-600 dark:text-gray-300">{props.t("file").no_differences}</p>
              </div>
            }>
              <Show when={!tooBig()} fallback={
                <div class="flex h-48 flex-col items-center justify-center gap-2 text-center">
                  <i class="fa-solid fa-file-circle-exclamation text-2xl text-gray-300 dark:text-gray-600"></i>
                  <p class="text-sm text-gray-600 dark:text-gray-300">{props.t("file").compare_too_big}</p>
                </div>
              }>
                <Show when={diff()}>
                  {(value) => (
                    <DiffViewer
                      path={props.repoPath}
                      file={props.filePath}
                      diff={value()}
                      class="h-full text-xs"
                      isStaged={true}
                    />
                  )}
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}
