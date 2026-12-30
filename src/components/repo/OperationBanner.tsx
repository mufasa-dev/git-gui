import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import type { Repo } from "../../models/Repo.model";
import { useApp } from "../../context/AppContext";
import { useRepoContext } from "../../context/RepoContext";
import { notify } from "../../utils/notifications";
import {
  abortOperation, continueOperation, getOperation, skipOperation,
  type OperationInfo, type OperationKind, type OperationResult,
} from "../../services/gitService";
import ConfirmModal from "../ui/ConfirmModal";

type Props = {
  repo: Repo;
  setRepoBusy: (repoPath: string, busy: boolean) => void;
  /** Leva para a lista de Alterações, onde os conflitos são resolvidos. */
  onResolve: () => void;
};

type Action = "continue" | "skip" | "abort";

/** Resolver um arquivo por fora (outro editor, terminal) não muda a contagem de alterações. */
const POLL_INTERVAL = 4000;

const NAMES: Record<OperationKind, string> = {
  merge: "Merge",
  squash: "Merge squash",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Revert",
};

const secondaryButton =
  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Faixa exibida enquanto há um merge, rebase, cherry-pick ou revert parado no meio,
 * tenha ele começado no app ou no terminal.
 */
export function OperationBanner(props: Props) {
  const { t } = useApp();
  const { commitDrafts, clearCommitDraft, refreshBranches, refreshLocalChanges } = useRepoContext();
  const tr = () => t("operation");
  const [operation, setOperation] = createSignal<OperationInfo | null>(null);
  const [running, setRunning] = createSignal<Action | null>(null);
  const [confirming, setConfirming] = createSignal<"skip" | "abort" | null>(null);
  let request = 0;

  /** Devolve true se a operação mudou desde a última leitura. */
  const load = async (repoPath: string) => {
    const id = ++request;
    try {
      const next = await getOperation(repoPath);
      if (id !== request) return false;
      const changed = JSON.stringify(next) !== JSON.stringify(operation());
      if (changed) setOperation(next);
      if (!next) setConfirming(null);
      return changed;
    } catch (error) {
      console.warn("Não foi possível ler a operação em andamento:", error);
      return false;
    }
  };

  createEffect(on(() => props.repo.path, () => {
    setOperation(null);
    setConfirming(null);
  }, { defer: true }));

  createEffect(on(
    () => [props.repo.path, props.repo.localChanges, props.repo.localChangesCount, props.repo.gitRevision, props.repo.activeBranch] as const,
    ([repoPath]) => void load(repoPath),
  ));

  const timer = window.setInterval(async () => {
    const repoPath = props.repo.path;
    if (running() || document.visibilityState !== "visible") return;
    if (await load(repoPath)) void refreshLocalChanges(repoPath).catch(() => undefined);
  }, POLL_INTERVAL);
  onCleanup(() => {
    request++;
    window.clearInterval(timer);
  });

  const conflictCount = () => operation()?.conflictedFiles.length ?? 0;
  /** Cherry-pick/revert vazio não vira commit: só dá para pular ou abortar. */
  const nothingToCommit = () => {
    const current = operation();
    return !!current && current.empty && !!current.commitSha
      && (current.kind === "cherry-pick" || current.kind === "revert");
  };
  const canContinue = () => conflictCount() === 0 && !nothingToCommit();

  /** O que o usuário digitou no campo de commit vale mais que a mensagem do git. */
  const typedMessage = () => {
    const draft = commitDrafts()[props.repo.path];
    if (!draft?.message.trim()) return undefined;
    return [draft.message.trim(), draft.description.trim()].filter(Boolean).join("\n\n");
  };
  const commitMessage = () => {
    const current = operation();
    if (!current || current.kind === "rebase") return "";
    return (typedMessage() ?? current.message ?? "").split("\n")[0];
  };

  const status = () => {
    const count = conflictCount();
    if (count === 1) return tr().conflict_one;
    if (count > 1) return tr().conflict_many.replace("{{count}}", String(count));
    return nothingToCommit() ? tr().empty : tr().ready;
  };

  const report = (kind: OperationKind, result: OperationResult) => {
    const name = NAMES[kind];
    if (result.status === "done") notify.success(name, tr().done.replace("{{op}}", name));
    else if (result.status === "conflict") notify.info(name, tr().next_conflict);
    else if (result.status === "empty") notify.info(name, tr().empty);
    else notify.info(name, tr().stopped);
  };

  const run = async (action: Action) => {
    const current = operation();
    if (!current || running()) return;
    const repoPath = props.repo.path;
    const { kind } = current;
    setConfirming(null);
    setRunning(action);
    props.setRepoBusy(repoPath, true);
    try {
      if (action === "abort") {
        await abortOperation(repoPath, kind);
        notify.info(NAMES[kind], tr().aborted.replace("{{op}}", NAMES[kind]));
      } else if (action === "skip") {
        report(kind, await skipOperation(repoPath, kind));
      } else {
        const message = kind === "rebase" ? undefined : typedMessage();
        const result = await continueOperation(repoPath, kind, message);
        if (message && result.status !== "empty") clearCommitDraft(repoPath);
        report(kind, result);
      }
    } catch (error) {
      notify.error(NAMES[kind], String(error));
    } finally {
      props.setRepoBusy(repoPath, false);
      await refreshBranches(repoPath).catch(() => undefined);
      if (repoPath === props.repo.path) await load(repoPath);
      setRunning(null);
    }
  };

  const icon = (action: Action, name: string) =>
    running() === action ? "fa-solid fa-circle-notch animate-spin" : `fa-solid ${name}`;

  return (
    <Show when={operation()}>
      {(current) => (
        <>
          <div
            role="status"
            class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-y px-4 py-2 text-sm"
            classList={{
              "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/60 dark:text-amber-100": !canContinue(),
              "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-500/30 dark:bg-blue-950/60 dark:text-blue-100": canContinue(),
            }}
          >
            <i class={canContinue() ? "fa-solid fa-circle-check text-blue-500" : "fa-solid fa-triangle-exclamation text-amber-500"} aria-hidden="true"></i>
            <div class="min-w-[240px] flex-1">
              <div class="flex flex-wrap items-center gap-x-2">
                <b>{tr().in_progress.replace("{{op}}", NAMES[current().kind])}</b>
                <Show when={current().step && current().total}>
                  <span class="rounded-full bg-black/10 px-2 text-xs font-semibold tabular-nums dark:bg-white/15">
                    {tr().step.replace("{{step}}", String(current().step)).replace("{{total}}", String(current().total))}
                  </span>
                </Show>
                <Show when={current().branch}>
                  <span class="text-xs"><i class="fa-solid fa-code-branch mr-1 text-[10px]"></i>{current().branch}</span>
                </Show>
                <span>{status()}</span>
              </div>
              <Show
                when={canContinue() && commitMessage()}
                fallback={
                  <Show when={current().commitSubject}>
                    <div class="truncate text-xs opacity-80" title={current().commitSubject!}>
                      {tr().stopped_at} <span class="font-mono">{current().commitSha?.slice(0, 8)}</span> {current().commitSubject}
                    </div>
                  </Show>
                }
              >
                <div class="truncate text-xs opacity-80" title={commitMessage()}>
                  {tr().commit_message}: {commitMessage()}
                </div>
              </Show>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class={`${secondaryButton} hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-300`}
                disabled={!!running()}
                onClick={() => setConfirming("abort")}
              >
                <i class={icon("abort", "fa-xmark")}></i>{tr().abort}
              </button>
              <Show when={current().canSkip}>
                <button
                  type="button"
                  class={`${secondaryButton} hover:bg-black/10 dark:hover:bg-white/10`}
                  disabled={!!running()}
                  onClick={() => setConfirming("skip")}
                >
                  <i class={icon("skip", "fa-forward-step")}></i>{tr().skip}
                </button>
              </Show>
              <Show when={conflictCount() > 0}>
                <button
                  type="button"
                  class={`${secondaryButton} bg-amber-500 text-white hover:bg-amber-600`}
                  disabled={!!running()}
                  onClick={props.onResolve}
                >
                  <i class="fa-solid fa-screwdriver-wrench"></i>{tr().resolve}
                </button>
              </Show>
              <button
                type="button"
                class={`${secondaryButton} bg-blue-600 text-white hover:bg-blue-700`}
                disabled={!!running() || !canContinue()}
                title={conflictCount() > 0 ? tr().continue_blocked : undefined}
                onClick={() => void run("continue")}
              >
                <i class={icon("continue", "fa-play")}></i>{tr().continue}
              </button>
            </div>
          </div>

          <ConfirmModal
            isOpen={!!confirming()}
            title={`${confirming() === "skip" ? tr().skip : tr().abort} (${NAMES[current().kind]})`}
            message={confirming() === "skip" ? tr().skip_confirm : tr().abort_confirm}
            confirmText={confirming() === "skip" ? tr().skip : tr().abort}
            isDanger
            onCancel={() => setConfirming(null)}
            onConfirm={() => void run(confirming()!)}
          />
        </>
      )}
    </Show>
  );
}
