import { createMemo, createSignal, onMount, Show } from "solid-js";
import CodeEditor from "../ui/CodeEditor";
import { readWorktreeFile, saveWorktreeFile } from "../../services/gitService";
import { notify } from "../../utils/notifications";
import { useRepoContext } from "../../context/RepoContext";

type Props = {
  repoPath: string;
  filePath: string;
  branchContent: string | null;
  searchPattern?: RegExp | null;
  initialLine?: number;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
  t: any;
};

const toLf = (text: string) => text.replace(/\r\n/g, "\n");

/**
 * Edita a cópia local (working tree) do arquivo. O texto é editado com quebras
 * de linha "\n" e salvo de volta com o mesmo padrão do arquivo original
 * (CRLF continua CRLF), para não gerar um diff inteiro só de fim de linha.
 */
export function FileEditPanel(props: Props) {
  const { refreshLocalChanges } = useRepoContext();
  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  const [original, setOriginal] = createSignal("");
  const [value, setValue] = createSignal("");
  const [lineEnding, setLineEnding] = createSignal<"\n" | "\r\n">("\n");

  const dirty = createMemo(() => !loading() && value() !== original());
  const differsFromBranch = createMemo(() =>
    props.branchContent !== null && !loading() && toLf(props.branchContent) !== original(),
  );

  const updateValue = (next: string) => {
    setValue(next);
    props.onDirtyChange(next !== original());
  };

  onMount(async () => {
    try {
      const content = await readWorktreeFile(props.repoPath, props.filePath);
      const normalized = toLf(content);
      setLineEnding(content.includes("\r\n") ? "\r\n" : "\n");
      setOriginal(normalized);
      setValue(normalized);
    } catch (error) {
      setLoadError(String(error));
    } finally {
      setLoading(false);
    }
  });

  const save = async () => {
    if (!dirty() || saving()) return;
    setSaving(true);
    try {
      // Se o arquivo mudou no disco desde que o editor abriu (outro editor, git...),
      // salvar esta cópia desfaria essas mudanças: pede confirmação antes.
      const onDisk = await readWorktreeFile(props.repoPath, props.filePath).catch(() => null);
      if (onDisk !== null && toLf(onDisk) !== original() && !window.confirm(props.t("file").changed_on_disk_confirm)) {
        return;
      }
      const text = lineEnding() === "\r\n" ? value().replace(/\n/g, "\r\n") : value();
      await saveWorktreeFile(props.repoPath, props.filePath, text);
      setOriginal(value());
      props.onDirtyChange(false);
      notify.success(props.t("file").saved, props.t("file").saved_hint);
      void refreshLocalChanges(props.repoPath).catch(() => undefined);
    } catch (error) {
      notify.error(props.t("error").error, String(error));
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setValue(original());
    props.onDirtyChange(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void save();
    }
  };

  return (
    <div class="flex flex-col min-w-0 min-h-[320px] rounded-xl border border-blue-500/40 bg-white dark:bg-gray-800 overflow-hidden" onKeyDown={onKeyDown}>
      <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 dark:border-gray-700 bg-blue-50 dark:bg-blue-500/10 px-3 py-2">
        <i class="fa-solid fa-pen text-blue-500 text-xs"></i>
        <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{props.t("file").editing_local_copy}</span>
        <Show when={dirty()}>
          <span class="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <span class="h-1.5 w-1.5 rounded-full bg-current"></span>{props.t("file").unsaved_changes}
          </span>
        </Show>
        <div class="ml-auto flex items-center gap-2">
          <span class="hidden md:inline text-xs text-gray-400">{props.t("file").editor_shortcuts}</span>
          <Show when={dirty()}>
            <button
              type="button"
              onClick={discard}
              disabled={saving()}
              class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700/70 transition-colors"
            >
              {props.t("file").discard_edits}
            </button>
          </Show>
          <button
            type="button"
            onClick={props.onClose}
            disabled={saving()}
            class="rounded-lg px-3 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700/70 transition-colors"
          >
            {props.t("file").close_editor}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!dirty() || saving()}
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            <i class={saving() ? "fa-solid fa-circle-notch animate-spin" : "fa-solid fa-floppy-disk"}></i>
            {props.t("file").save}
          </button>
        </div>
      </div>

      <Show when={differsFromBranch()}>
        <div class="flex items-start gap-2 border-b border-amber-200 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <i class="fa-solid fa-circle-info mt-0.5"></i>
          <span>{props.t("file").worktree_differs}</span>
        </div>
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="flex flex-1 items-center justify-center gap-2 text-sm text-gray-400">
            <i class="fa-solid fa-circle-notch animate-spin"></i>{props.t("common").loading}
          </div>
        }
      >
        <Show
          when={!loadError()}
          fallback={
            <div class="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
              <i class="fa-solid fa-file-circle-exclamation text-3xl text-gray-300 dark:text-gray-600"></i>
              <p class="text-sm text-gray-600 dark:text-gray-300">{props.t("file").edit_unavailable}</p>
              <p class="max-w-md text-xs text-gray-500">{loadError()}</p>
            </div>
          }
        >
          {/* Posição absoluta: linhas longas rolam dentro do editor em vez de alargar a página. */}
          <div class="relative h-[calc(100vh-330px)] min-h-[280px] min-w-0">
            <div class="absolute inset-0">
              <CodeEditor
                value={value()}
                fileName={props.filePath}
                onInput={updateValue}
                searchPattern={props.searchPattern}
                initialLine={props.initialLine}
                fill
                findReplace
              />
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
