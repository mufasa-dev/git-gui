import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { notify } from "../../utils/notifications";
import { formatRelativeDate } from "../../utils/date";
import { remoteAuth } from "../../services/remoteAuth";
import { markFetched } from "../../services/autoFetchService";
import {
  deleteBranches, fetchRepo, listCleanupBranches, restoreBranches,
  type BranchRef, type CleanupBranch,
} from "../../services/gitService";

type Props = {
  open: boolean;
  repoPath: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
};

type Busy = "loading" | "fetching" | "deleting" | "restoring";

export default function BranchCleanupModal(props: Props) {
  const { t, locale } = useApp();
  const tr = () => t("branch_cleanup");
  const [branches, setBranches] = createSignal<CleanupBranch[]>([]);
  const [base, setBase] = createSignal("");
  const [selected, setSelected] = createSignal<Set<string>>(new Set());
  const [busy, setBusy] = createSignal<Busy | null>(null);
  const [error, setError] = createSignal("");
  /** Última leva apagada, para poder restaurar. */
  const [deleted, setDeleted] = createSignal<BranchRef[]>([]);
  let request = 0;

  /** Já integrada: apagar não perde nada. */
  const isSafe = (branch: CleanupBranch) => branch.merged || branch.squashed;

  const load = async () => {
    const id = ++request;
    setBusy("loading");
    setError("");
    try {
      const result = await listCleanupBranches(props.repoPath);
      if (id !== request) return;
      setBase(result.base);
      setBranches(result.branches);
      // Só as seguras vêm marcadas; as outras dependem de uma escolha explícita.
      setSelected(new Set(result.branches.filter(isSafe).map((branch) => branch.name)));
    } catch (cause) {
      if (id !== request) return;
      setBranches([]);
      setError(String(cause));
    } finally {
      if (id === request) setBusy(null);
    }
  };

  // Memo: cada atualização do repositório recria as props, e isso não é uma reabertura.
  const openedRepo = createMemo(() => (props.open ? props.repoPath : null));
  createEffect(on(openedRepo, (repoPath) => {
    if (!repoPath) return;
    setDeleted([]);
    setBranches([]);
    void load();
  }));

  const checkRemote = async () => {
    setBusy("fetching");
    try {
      const { remoteUrl, provider, token } = await remoteAuth(props.repoPath);
      if (!remoteUrl) {
        notify.info(tr().title, tr().no_remote);
        return;
      }
      await fetchRepo(props.repoPath, "origin", token, provider, { prune: true });
      markFetched(props.repoPath);
      await load();
      await props.onChanged();
    } catch (cause) {
      notify.error(tr().title, String(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (name: string) => setSelected((previous) => {
    const next = new Set(previous);
    if (!next.delete(name)) next.add(name);
    return next;
  });
  const chosen = () => branches().filter((branch) => selected().has(branch.name));
  const allSelected = () => branches().length > 0 && chosen().length === branches().length;
  const atRisk = () => chosen().filter((branch) => !isSafe(branch) && branch.uniqueCommits > 0);
  const countText = (one: string, many: string, count: number) =>
    count === 1 ? one : many.replace("{{count}}", String(count));

  const remove = async () => {
    const targets = chosen().map(({ name, sha }) => ({ name, sha }));
    if (!targets.length || busy()) return;
    setBusy("deleting");
    try {
      const results = await deleteBranches(props.repoPath, targets);
      const removed = results.filter((result) => !result.error).map(({ name, sha }) => ({ name, sha }));
      const failed = results.filter((result) => result.error);
      setDeleted(removed);
      if (removed.length) notify.success(tr().title, countText(tr().deleted_one, tr().deleted_many, removed.length));
      if (failed.length) notify.error(tr().failed, failed.map((result) => `${result.name}: ${result.error}`).join("\n"));
      await load();
      await props.onChanged();
    } catch (cause) {
      notify.error(tr().failed, String(cause));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    setBusy("restoring");
    try {
      const results = await restoreBranches(props.repoPath, deleted());
      const failed = results.filter((result) => result.error);
      if (failed.length) notify.error(tr().failed, failed.map((result) => `${result.name}: ${result.error}`).join("\n"));
      else notify.success(tr().title, tr().restored);
      setDeleted(failed.map(({ name, sha }) => ({ name, sha })));
      await load();
      await props.onChanged();
    } catch (cause) {
      notify.error(tr().failed, String(cause));
    } finally {
      setBusy(null);
    }
  };

  const badge = (text: string, tone: string, title: string) => (
    <span class={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${tone}`} title={title}>{text}</span>
  );

  return (
    <Dialog
      open={props.open}
      title={tr().title}
      icon="fa-solid fa-broom"
      width="min(680px, 94vw)"
      bodyClass="p-0"
      onClose={() => !busy() && props.onClose()}
    >
      <div class="text-gray-700 dark:text-gray-200">
        <div class="flex items-center gap-4 border-b border-gray-200 px-5 py-3 dark:border-gray-700">
          <p class="min-w-0 flex-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
            {tr().description.replace("{{base}}", base() || "...")}
          </p>
          <button
            type="button"
            class="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700"
            title={tr().check_remote_hint}
            disabled={!!busy()}
            onClick={() => void checkRemote()}
          >
            <i class={`fa-solid mr-1.5 ${busy() === "fetching" ? "fa-circle-notch animate-spin" : "fa-rotate"}`}></i>
            {tr().check_remote}
          </button>
        </div>

        <Show when={branches().length > 0}>
          <label class="flex cursor-pointer items-center gap-3 border-b border-gray-200 px-5 py-2 text-xs font-semibold dark:border-gray-700">
            <input
              type="checkbox"
              checked={allSelected()}
              onChange={(event) => setSelected(new Set(event.currentTarget.checked ? branches().map((branch) => branch.name) : []))}
            />
            {t("common").select_all}
          </label>
        </Show>

        <div class="max-h-[45vh] min-h-32 overflow-y-auto">
          <Show
            when={branches().length > 0}
            fallback={
              <div class="flex h-32 items-center justify-center px-6 text-center text-sm text-gray-500 dark:text-gray-400">
                {busy() === "loading" ? t("common").loading : error() || tr().none}
              </div>
            }
          >
            <For each={branches()}>
              {(branch) => (
                <label class="flex cursor-pointer items-center gap-3 border-b border-gray-100 px-5 py-2.5 hover:bg-gray-50 dark:border-gray-700/60 dark:hover:bg-gray-700/40">
                  <input type="checkbox" checked={selected().has(branch.name)} onChange={() => toggle(branch.name)} />
                  <div class="min-w-0 flex-1">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="truncate text-sm font-semibold" title={branch.name}>{branch.name}</span>
                      <Show when={branch.merged}>
                        {badge(tr().merged, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", tr().merged_hint)}
                      </Show>
                      <Show when={branch.squashed}>
                        {badge(tr().squashed, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", tr().squashed_hint)}
                      </Show>
                      <Show when={branch.gone}>
                        {badge(tr().gone, "bg-gray-500/15 text-gray-600 dark:text-gray-300", tr().gone_hint)}
                      </Show>
                    </div>
                    <div class="truncate text-xs text-gray-500 dark:text-gray-400">
                      {formatRelativeDate(new Date(branch.date * 1000).toISOString(), t, locale())} · {branch.subject}
                    </div>
                    <Show when={!isSafe(branch) && branch.uniqueCommits > 0}>
                      <div class="mt-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                        <i class="fa-solid fa-triangle-exclamation mr-1"></i>
                        {countText(tr().unique_one, tr().unique_many, branch.uniqueCommits)}
                      </div>
                    </Show>
                  </div>
                </label>
              )}
            </For>
          </Show>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-3 rounded-b-xl border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/40">
          <p class="min-w-0 flex-1 text-xs" classList={{ "text-amber-700 dark:text-amber-300": atRisk().length > 0, "text-gray-500 dark:text-gray-400": !atRisk().length }}>
            {atRisk().length ? countText(tr().risk_one, tr().risk_many, atRisk().length) : tr().local_only}
          </p>
          <Show when={deleted().length > 0}>
            <button
              type="button"
              class="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700"
              disabled={!!busy()}
              onClick={() => void restore()}
            >
              <i class="fa-solid fa-rotate-left mr-2"></i>{countText(tr().restore_one, tr().restore_many, deleted().length)}
            </button>
          </Show>
          <button
            type="button"
            class="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!!busy() || chosen().length === 0}
            onClick={() => void remove()}
          >
            <i class={`fa-solid mr-2 ${busy() === "deleting" ? "fa-circle-notch animate-spin" : "fa-trash"}`}></i>
            {countText(tr().delete_one, tr().delete_many, chosen().length)}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
