import { createEffect, createSignal, For, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import CommitMessage from "../ui/CommitMessage";
import { useApp } from "../../context/AppContext";
import { notify } from "../../utils/notifications";
import { formatRelativeDate } from "../../utils/date";
import { createBranch } from "../../services/gitService";
import {
  getReflog, getUndoPreview, resetToCommit, undoLastAction,
  type ReflogEntry, type ReflogKind, type ResetMode, type UndoPreview,
} from "../../services/historyService";

type Props = {
  open: boolean;
  repoPath: string | null;
  onClose: () => void;
  /** Chamado depois de qualquer mudança (para atualizar branches, commits e alterações). */
  onChanged: () => Promise<void> | void;
};

const KIND_STYLE: Record<ReflogKind, { icon: string; tile: string }> = {
  commit: { icon: "fa-code-commit", tile: "bg-blue-500/15 text-blue-600 dark:text-blue-300" },
  amend: { icon: "fa-pen-to-square", tile: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300" },
  initial: { icon: "fa-seedling", tile: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" },
  checkout: { icon: "fa-code-branch", tile: "bg-violet-500/15 text-violet-600 dark:text-violet-300" },
  reset: { icon: "fa-backward-step", tile: "bg-rose-500/15 text-rose-600 dark:text-rose-300" },
  merge: { icon: "fa-code-merge", tile: "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300" },
  pull: { icon: "fa-download", tile: "bg-sky-500/15 text-sky-600 dark:text-sky-300" },
  rebase: { icon: "fa-layer-group", tile: "bg-amber-500/15 text-amber-600 dark:text-amber-300" },
  "cherry-pick": { icon: "fa-hand-holding-heart", tile: "bg-pink-500/15 text-pink-600 dark:text-pink-300" },
  revert: { icon: "fa-arrow-rotate-left", tile: "bg-orange-500/15 text-orange-600 dark:text-orange-300" },
  branch: { icon: "fa-code-fork", tile: "bg-teal-500/15 text-teal-600 dark:text-teal-300" },
  other: { icon: "fa-circle-dot", tile: "bg-gray-500/15 text-gray-600 dark:text-gray-300" },
};

const RESET_MODES: { mode: ResetMode; icon: string; danger?: boolean }[] = [
  { mode: "keep", icon: "fa-shield-halved" },
  { mode: "soft", icon: "fa-box-archive" },
  { mode: "mixed", icon: "fa-file-pen" },
  { mode: "hard", icon: "fa-triangle-exclamation", danger: true },
];

export default function UndoPanel(props: Props) {
  const { t, locale } = useApp();
  const [preview, setPreview] = createSignal<UndoPreview | null>(null);
  const [entries, setEntries] = createSignal<ReflogEntry[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  /** Entrada do histórico com o formulário "voltar para aqui" / "criar branch" aberto. */
  const [expanded, setExpanded] = createSignal<{ sha: string; index: number; action: "reset" | "branch" } | null>(null);
  const [resetMode, setResetMode] = createSignal<ResetMode>("keep");
  const [branchName, setBranchName] = createSignal("");

  const tx = () => t("undo");

  const load = async () => {
    if (!props.repoPath) return;
    setLoading(true);
    try {
      const [nextPreview, nextEntries] = await Promise.all([
        getUndoPreview(props.repoPath),
        getReflog(props.repoPath, 100),
      ]);
      setPreview(nextPreview);
      setEntries(nextEntries);
    } catch (error) {
      notify.error(tx().title, String(error));
    } finally {
      setLoading(false);
    }
  };

  createEffect(on(() => [props.open, props.repoPath] as const, ([open]) => {
    setExpanded(null);
    if (open) void load();
  }));

  const relative = (timestamp: number) =>
    timestamp ? formatRelativeDate(new Date(timestamp * 1000).toISOString(), t, locale()) : "";

  const kindLabel = (kind: ReflogKind) => tx().kinds[kind] ?? tx().kinds.other;

  /** Texto do que a ação fez, ex.: "main → feature/x" ou o assunto do commit. */
  const describe = (entry: { kind: ReflogKind; message: string; subject: string }) => {
    if (entry.kind === "checkout") {
      const match = entry.message.match(/^moving from (.+) to (.+)$/);
      if (match) return `${match[1]} → ${match[2]}`;
    }
    return entry.subject || entry.message;
  };

  /** Texto da ação: troca de branch "a → b" em texto simples; commits com o destaque do app (feat:, v2.0.0...). */
  const DescribeText = (p: { entry: { kind: ReflogKind; message: string; subject: string }; class: string }) => (
    <Show when={p.entry.kind !== "checkout" && p.entry.subject} fallback={<p class={p.class}>{describe(p.entry)}</p>}>
      <CommitMessage message={p.entry.subject} class={`${p.class} whitespace-nowrap`} />
    </Show>
  );

  const plan = () => {
    const current = preview();
    if (!current?.available) return "";
    if (current.mode === "checkout") return tx().plan_checkout.replace("{{branch}}", current.checkoutTarget ?? "");
    if (current.mode === "soft") return tx().plan_soft;
    if (current.kind === "rebase") return tx().plan_rebase.replace("{{target}}", current.targetSubject);
    return tx().plan_keep.replace("{{target}}", current.targetSubject);
  };

  const blockedMessage = () => {
    const reason = preview()?.blockedReason ?? "";
    if (reason === "initial") return tx().blocked_initial;
    if (reason.startsWith("in_progress")) return tx().blocked_in_progress;
    return tx().nothing;
  };

  const friendlyError = (error: unknown) => {
    const message = String(error);
    if (message === "changed") return tx().error_changed;
    if (message.startsWith("in_progress")) return tx().blocked_in_progress;
    return message;
  };

  const afterChange = async () => {
    await props.onChanged();
    await load();
  };

  const doUndo = async () => {
    const current = preview();
    if (!props.repoPath || !current?.available) return;
    setBusy(true);
    try {
      await undoLastAction(props.repoPath, current.currentSha);
      notify.success(tx().title, tx().done.replace("{{action}}", kindLabel(current.kind)));
      await afterChange();
    } catch (error) {
      notify.error(tx().title, friendlyError(error));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const doReset = async (sha: string) => {
    if (!props.repoPath) return;
    setBusy(true);
    try {
      await resetToCommit(props.repoPath, sha, resetMode());
      notify.success(tx().title, tx().reset_done.replace("{{sha}}", sha.slice(0, 7)));
      setExpanded(null);
      await afterChange();
    } catch (error) {
      notify.error(tx().title, friendlyError(error));
    } finally {
      setBusy(false);
    }
  };

  const doCreateBranch = async (sha: string) => {
    const name = branchName().trim();
    if (!props.repoPath || !name) return;
    setBusy(true);
    try {
      await createBranch(name, "", false, sha, props.repoPath);
      notify.success(tx().title, tx().branch_created.replace("{{branch}}", name));
      setExpanded(null);
      setBranchName("");
      await afterChange();
    } catch (error) {
      notify.error(tx().title, String(error));
    } finally {
      setBusy(false);
    }
  };

  const openForm = (entry: ReflogEntry, action: "reset" | "branch") => {
    const current = expanded();
    if (current && current.index === entry.index && current.action === action) {
      setExpanded(null);
      return;
    }
    setResetMode("keep");
    setBranchName(action === "branch" ? `recuperado-${entry.sha.slice(0, 7)}` : "");
    setExpanded({ sha: entry.sha, index: entry.index, action });
  };

  const isExpanded = (entry: ReflogEntry, action: "reset" | "branch") =>
    expanded()?.index === entry.index && expanded()?.action === action;

  const rowButton = "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white";

  return (
    <Dialog
      open={props.open}
      title={tx().title}
      icon="fa-solid fa-rotate-left"
      width="680px"
      bodyClass="p-0"
      onClose={props.onClose}
      closeOnClickOutside
    >
      <div class="flex max-h-[75vh] flex-col">
        {/* Última ação */}
        <div class="border-b border-gray-200 p-5 dark:border-gray-700">
          <p class="mb-3 text-[11px] font-semibold uppercase tracking-wider text-gray-400">{tx().last_action}</p>

          <Show when={!loading() || preview()} fallback={
            <div class="flex animate-pulse items-center gap-3">
              <div class="h-11 w-11 rounded-xl bg-gray-200 dark:bg-gray-700" />
              <div class="flex-1 space-y-2">
                <div class="h-3 w-1/3 rounded bg-gray-200 dark:bg-gray-700" />
                <div class="h-3 w-2/3 rounded bg-gray-200 dark:bg-gray-700" />
              </div>
            </div>
          }>
            <Show when={preview()?.available} fallback={
              <div class="flex items-center gap-3 rounded-xl border border-dashed border-gray-300 px-4 py-3 text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">
                <i class="fa-solid fa-circle-info" />
                {blockedMessage()}
              </div>
            }>
              {(_) => {
                const current = () => preview()!;
                return (
                  <div class="rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/40">
                    <div class="flex items-start gap-3">
                      <div class={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg ${KIND_STYLE[current().kind].tile}`}>
                        <i class={`fa-solid ${KIND_STYLE[current().kind].icon}`} />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-semibold text-gray-900 dark:text-white">{kindLabel(current().kind)}</span>
                          <Show when={current().steps > 1}>
                            <span class="rounded-full bg-gray-200 px-2 text-[11px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                              {tx().steps.replace("{{count}}", String(current().steps))}
                            </span>
                          </Show>
                          <span class="text-xs text-gray-400">{relative(current().timestamp)}</span>
                        </div>
                        <div class="mt-0.5 min-w-0" title={describe(current())}>
                          <DescribeText entry={current()} class="truncate text-sm text-gray-600 dark:text-gray-300" />
                        </div>
                        <p class="mt-2 flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                          <i class="fa-solid fa-arrow-turn-up mt-0.5 -scale-x-100 rotate-90 text-[10px]" />
                          <span>{plan()}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy()}
                        onClick={() => void doUndo()}
                        class="inline-flex shrink-0 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
                      >
                        <i class={`fa-solid ${busy() ? "fa-spinner animate-spin" : "fa-rotate-left"}`} />
                        {tx().undo}
                      </button>
                    </div>

                    <Show when={current().pushed}>
                      <div class="mt-3 flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                        <i class="fa-solid fa-triangle-exclamation mt-0.5" />
                        <span>{tx().pushed_warning}</span>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </Show>
          </Show>
        </div>

        {/* Histórico */}
        <div class="flex items-center justify-between px-5 pb-2 pt-4">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{tx().history}</p>
          <button type="button" class={rowButton} disabled={loading()} onClick={() => void load()} title={tx().refresh}>
            <i class={`fa-solid fa-rotate-right ${loading() ? "animate-spin" : ""}`} />
          </button>
        </div>
        <p class="px-5 pb-2 text-xs text-gray-500 dark:text-gray-400">{tx().history_hint}</p>

        <div class="min-h-0 flex-1 overflow-auto px-3 pb-4">
          <Show when={!loading() && entries().length === 0}>
            <p class="px-2 py-6 text-center text-sm text-gray-500">{tx().nothing}</p>
          </Show>
          <div class="relative">
            <For each={entries()}>
              {(entry, position) => (
                <div class="group/entry relative pl-7">
                  {/* Linha do tempo */}
                  <span class="absolute left-[13px] top-0 h-full w-px bg-gray-200 dark:bg-gray-700" classList={{ "top-1/2": position() === 0 }} />
                  <span
                    class="absolute left-[9px] top-[18px] h-[9px] w-[9px] rounded-full ring-2 ring-white dark:ring-gray-800"
                    classList={{ "bg-blue-500": entry.index === 0, "bg-gray-300 dark:bg-gray-600": entry.index !== 0 }}
                  />

                  <div class="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-gray-100 dark:hover:bg-white/5">
                    <div class={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs ${KIND_STYLE[entry.kind].tile}`}>
                      <i class={`fa-solid ${KIND_STYLE[entry.kind].icon}`} />
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2">
                        <span class="text-sm font-medium text-gray-800 dark:text-gray-100">{kindLabel(entry.kind)}</span>
                        <Show when={entry.index === 0}>
                          <span class="rounded-full bg-blue-500/15 px-1.5 text-[10px] font-semibold text-blue-600 dark:text-blue-300">{tx().current}</span>
                        </Show>
                      </div>
                      <div class="min-w-0" title={`${entry.action}: ${entry.message}`}>
                        <DescribeText entry={entry} class="truncate text-xs text-gray-500 dark:text-gray-400" />
                      </div>
                    </div>
                    <div class="hidden shrink-0 items-center gap-0.5 group-hover/entry:flex" classList={{ "!flex": expanded()?.index === entry.index }}>
                      <Show when={entry.index !== 0}>
                        <button type="button" class={rowButton} onClick={() => openForm(entry, "reset")} title={tx().go_back_hint}>
                          <i class="fa-solid fa-clock-rotate-left" />{tx().go_back}
                        </button>
                      </Show>
                      <button type="button" class={rowButton} onClick={() => openForm(entry, "branch")} title={tx().create_branch_hint}>
                        <i class="fa-solid fa-code-branch" />
                      </button>
                    </div>
                    <div class="w-44 shrink-0 text-right">
                      <p class="font-mono text-[11px] text-gray-500 dark:text-gray-400">{entry.sha.slice(0, 7)}</p>
                      <p class="whitespace-nowrap text-[11px] text-gray-400">{relative(entry.timestamp)}</p>
                    </div>
                  </div>

                  {/* Voltar para aqui */}
                  <Show when={isExpanded(entry, "reset")}>
                    <div class="mb-2 ml-2 mr-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-900/50">
                      <p class="mb-2 text-xs font-medium text-gray-600 dark:text-gray-300">{tx().choose_mode}</p>
                      <div class="grid grid-cols-2 gap-2">
                        <For each={RESET_MODES}>
                          {(option) => (
                            <button
                              type="button"
                              onClick={() => setResetMode(option.mode)}
                              class="flex items-start gap-2 rounded-lg border p-2 text-left transition-colors"
                              classList={{
                                "border-blue-500 bg-blue-500/10 ring-1 ring-blue-500/40": resetMode() === option.mode && !option.danger,
                                "border-red-500 bg-red-500/10 ring-1 ring-red-500/40": resetMode() === option.mode && !!option.danger,
                                "border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-600": resetMode() !== option.mode,
                              }}
                            >
                              <i class={`fa-solid ${option.icon} mt-0.5 text-xs`} classList={{ "text-red-500": !!option.danger, "text-blue-500": !option.danger }} />
                              <span class="min-w-0">
                                <span class="block text-xs font-semibold text-gray-800 dark:text-gray-100">{tx().modes[option.mode].title}</span>
                                <span class="block text-[11px] leading-snug text-gray-500 dark:text-gray-400">{tx().modes[option.mode].hint}</span>
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                      <div class="mt-3 flex justify-end gap-2">
                        <button type="button" class={rowButton} onClick={() => setExpanded(null)}>{t("common").cancel}</button>
                        <button
                          type="button"
                          disabled={busy()}
                          onClick={() => void doReset(entry.sha)}
                          class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-60"
                          classList={{ "bg-red-600 hover:bg-red-500": resetMode() === "hard", "bg-blue-600 hover:bg-blue-500": resetMode() !== "hard" }}
                        >
                          <i class={`fa-solid ${busy() ? "fa-spinner animate-spin" : "fa-clock-rotate-left"}`} />
                          {tx().go_back_to.replace("{{sha}}", entry.sha.slice(0, 7))}
                        </button>
                      </div>
                    </div>
                  </Show>

                  {/* Criar branch aqui (recuperar commits perdidos) */}
                  <Show when={isExpanded(entry, "branch")}>
                    <form
                      class="mb-2 ml-2 mr-2 flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-900/50"
                      onSubmit={(event) => { event.preventDefault(); void doCreateBranch(entry.sha); }}
                    >
                      <i class="fa-solid fa-code-branch text-xs text-gray-400" />
                      <input
                        ref={(el) => requestAnimationFrame(() => el.select())}
                        value={branchName()}
                        onInput={(event) => setBranchName(event.currentTarget.value)}
                        placeholder={tx().branch_name}
                        class="min-w-0 flex-1 rounded-md border border-gray-300 bg-gray-50 px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800"
                      />
                      <button
                        type="submit"
                        disabled={busy() || !branchName().trim()}
                        class="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        {tx().create_branch}
                      </button>
                    </form>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
