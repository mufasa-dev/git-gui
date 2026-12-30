import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { notify } from "../../utils/notifications";
import { formatContributorName } from "../../utils/user";
import {
  getRebasePlan, startInteractiveRebase,
  type RebaseCommit, type RebasePlan, type RebaseStep,
} from "../../services/gitService";
import type { CommitActionTarget } from "./CommitActionModals";

type Props = {
  repoPath: string;
  /** Commit mais antigo a editar; o plano vai dele até o topo da branch. */
  from: CommitActionTarget | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onResolveConflicts: () => void;
};

type Action = RebaseStep["action"];

const subjectOf = (message: string) => message.split("\n")[0];
const iconButton =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-30";
const idleButton = "text-gray-500 hover:bg-gray-200 dark:text-gray-400 dark:hover:bg-gray-700";

export default function InteractiveRebaseModal(props: Props) {
  const { t } = useApp();
  const tr = () => t("rebase_i");
  const [plan, setPlan] = createSignal<RebasePlan | null>(null);
  const [error, setError] = createSignal("");
  /** Na ordem da tela: o mais novo em cima, como na lista de commits. */
  const [rows, setRows] = createSignal<RebaseCommit[]>([]);
  const [actions, setActions] = createSignal<Record<string, Action>>({});
  /** Mensagens digitadas, pelo commit que as recebe. */
  const [messages, setMessages] = createSignal<Record<string, string>>({});
  const [editing, setEditing] = createSignal<string | null>(null);
  const [dragging, setDragging] = createSignal<string | null>(null);
  const [running, setRunning] = createSignal(false);
  let list: HTMLDivElement | undefined;
  let request = 0;

  const reset = (next: RebasePlan) => {
    setRows([...next.commits].reverse());
    setActions({});
    setMessages({});
    setEditing(null);
  };

  createEffect(on(() => props.from?.hash, async (hash) => {
    const id = ++request;
    setPlan(null);
    setError("");
    setRows([]);
    if (!hash) return;
    try {
      const next = await getRebasePlan(props.repoPath, hash);
      if (id !== request) return;
      reset(next);
      setPlan(next);
    } catch (cause) {
      if (id === request) setError(String(cause));
    }
  }));

  const actionOf = (hash: string): Action => actions()[hash] ?? "pick";
  const setAction = (hash: string, action: Action) =>
    setActions((previous) => ({ ...previous, [hash]: previous[hash] === action ? "pick" : action }));

  /** Quem recebe cada "juntar" (o commit mantido logo abaixo) e os que ficaram sem destino. */
  const groups = createMemo(() => {
    const members = new Map<string, RebaseCommit[]>();
    const orphans = new Set<string>();
    let target: string | null = null;
    for (const commit of [...rows()].reverse()) {
      const action = actionOf(commit.hash);
      if (action === "drop") continue;
      if (action === "pick") {
        target = commit.hash;
        members.set(commit.hash, [commit]);
      } else if (target) {
        members.get(target)!.push(commit);
      } else {
        orphans.add(commit.hash);
      }
    }
    return { members, orphans };
  });

  const finalMessage = (commit: RebaseCommit) =>
    messages()[commit.hash]
    ?? (groups().members.get(commit.hash) ?? [commit]).map((member) => member.message).join("\n\n");

  /** Do mais antigo para o mais novo, como o git executa. */
  const steps = createMemo<RebaseStep[]>(() => [...rows()].reverse().map((commit) => {
    const action = actionOf(commit.hash);
    const message = action === "pick" ? finalMessage(commit).trim() : "";
    return message && message !== commit.message.trim()
      ? { hash: commit.hash, action, message }
      : { hash: commit.hash, action };
  }));

  /** Primeiro passo diferente do histórico atual: dali em diante os commits são reescritos. */
  const firstChange = () => {
    const commits = plan()?.commits ?? [];
    return steps().findIndex((step, index) => step.hash !== commits[index]?.hash || step.action !== "pick" || !!step.message);
  };
  const rewritesPublished = () => {
    const start = firstChange();
    return start >= 0 && !!plan()?.commits.slice(start).some((commit) => commit.published);
  };
  const resultCount = () => steps().filter((step) => step.action === "pick").length;
  const emptyMessage = () => rows().some((commit) => actionOf(commit.hash) === "pick" && messages()[commit.hash]?.trim() === "");

  const blocked = () => {
    if (plan()?.dirty) return tr().dirty;
    if (groups().orphans.size) return tr().orphan;
    if (rows().length && resultCount() === 0) return tr().all_dropped;
    if (emptyMessage()) return tr().empty_message;
    return "";
  };
  const canApply = () => !!plan() && !running() && !blocked() && firstChange() >= 0;

  const move = (hash: string, to: number) => {
    const current = rows();
    const from = current.findIndex((commit) => commit.hash === hash);
    if (from < 0 || to < 0 || to >= current.length || from === to) return;
    const next = [...current];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setRows(next);
  };

  // Eventos de ponteiro em vez de drag-and-drop do HTML, que o WebView do Windows intercepta.
  const onPointerMove = (event: PointerEvent) => {
    const hash = dragging();
    if (!hash || !list) return;
    const area = list.getBoundingClientRect();
    if (event.clientY < area.top + 24) list.scrollTop -= 10;
    else if (event.clientY > area.bottom - 24) list.scrollTop += 10;

    const elements = [...list.querySelectorAll<HTMLElement>("[data-rebase-row]")];
    const from = elements.findIndex((element) => element.dataset.rebaseRow === hash);
    const middle = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    // Só troca depois do meio da linha vizinha; antes disso as duas ficariam se alternando.
    let to = from;
    while (to > 0 && event.clientY < middle(elements[to - 1])) to--;
    if (to === from) while (to < elements.length - 1 && event.clientY > middle(elements[to + 1])) to++;
    move(hash, to);
  };
  const stopDrag = () => {
    setDragging(null);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stopDrag);
    window.removeEventListener("pointercancel", stopDrag);
  };
  const startDrag = (event: PointerEvent, hash: string) => {
    if (event.button !== 0 || running()) return;
    event.preventDefault();
    setDragging(hash);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDrag);
    window.addEventListener("pointercancel", stopDrag);
  };
  onCleanup(stopDrag);

  const apply = async () => {
    const current = plan();
    const from = props.from;
    if (!current || !from || !canApply()) return;
    const published = rewritesPublished();
    setRunning(true);
    try {
      const result = await startInteractiveRebase(props.repoPath, from.hash, current.head, steps());
      props.onClose();
      if (result.status === "conflict") {
        // Daqui em diante quem conduz é a faixa de operação em andamento.
        notify.info(tr().title, tr().conflict);
        props.onResolveConflicts();
      } else if (result.status === "done") {
        notify.success(tr().title, published ? tr().done_published : tr().done);
      } else {
        notify.info(tr().title, t("operation").stopped);
      }
    } catch (cause) {
      notify.error(tr().title, String(cause));
    } finally {
      setRunning(false);
      await props.onChanged().catch(() => undefined);
    }
  };

  return (
    <Dialog
      open={Boolean(props.from)}
      title={tr().title}
      icon="fa-solid fa-list-ol"
      width="min(820px, 95vw)"
      bodyClass="p-0"
      onClose={() => !running() && props.onClose()}
    >
      <div class="text-gray-700 dark:text-gray-200">
        <p class="border-b border-gray-200 px-5 py-3 text-xs leading-5 text-gray-500 dark:border-gray-700 dark:text-gray-400">
          <Show when={plan()}>
            <span class="mr-2 font-semibold text-green-600 dark:text-green-400">
              <i class="fa-solid fa-code-branch mr-1"></i>{plan()!.branch}
            </span>
          </Show>
          {tr().description}
        </p>

        <div ref={list} class="max-h-[52vh] min-h-32 overflow-y-auto p-3" classList={{ "cursor-grabbing": !!dragging() }}>
          <Show
            when={rows().length > 0}
            fallback={
              <div class="flex h-28 items-center justify-center px-6 text-center text-sm text-gray-500 dark:text-gray-400">
                {error() || t("common").loading}
              </div>
            }
          >
            <For each={rows()}>
              {(commit, index) => {
                const action = () => actionOf(commit.hash);
                const members = () => groups().members.get(commit.hash)?.length ?? 1;
                const showEditor = () => action() === "pick" && (editing() === commit.hash || members() > 1);
                return (
                  <div
                    data-rebase-row={commit.hash}
                    class="mb-1.5 rounded-xl border px-2 py-1.5"
                    classList={{
                      "border-blue-500 bg-blue-50 shadow-lg dark:bg-blue-950/50": dragging() === commit.hash,
                      "border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800": dragging() !== commit.hash && !groups().orphans.has(commit.hash),
                      "border-red-400 bg-red-50 dark:bg-red-950/30": dragging() !== commit.hash && groups().orphans.has(commit.hash),
                      "ml-8": action() === "fixup",
                    }}
                  >
                    <div class="flex items-center gap-2">
                      <span
                        class="flex h-7 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-gray-400"
                        title={tr().drag}
                        onPointerDown={(event) => startDrag(event, commit.hash)}
                      >
                        <i class="fa-solid fa-grip-vertical"></i>
                      </span>
                      <span class="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400">{commit.hash.slice(0, 7)}</span>
                      <span
                        class="min-w-0 flex-1 truncate text-sm"
                        classList={{ "line-through opacity-50": action() === "drop", "opacity-70": action() === "fixup" }}
                        title={commit.message}
                      >
                        <Show when={action() === "fixup"}>
                          <i class="fa-solid fa-arrow-turn-down mr-1.5 text-xs text-violet-500"></i>
                        </Show>
                        {action() === "pick" ? subjectOf(finalMessage(commit)) : subjectOf(commit.message)}
                      </span>
                      <Show when={commit.published}>
                        <i class="fa-solid fa-cloud shrink-0 text-xs text-gray-400" title={tr().published}></i>
                      </Show>
                      <span class="hidden w-28 shrink-0 truncate text-xs text-gray-500 sm:block dark:text-gray-400">
                        {formatContributorName(commit.author)}
                      </span>
                      <button type="button" class={`${iconButton} ${idleButton}`} title={tr().up} aria-label={tr().up}
                        disabled={index() === 0 || running()} onClick={() => move(commit.hash, index() - 1)}>
                        <i class="fa-solid fa-arrow-up"></i>
                      </button>
                      <button type="button" class={`${iconButton} ${idleButton}`} title={tr().down} aria-label={tr().down}
                        disabled={index() === rows().length - 1 || running()} onClick={() => move(commit.hash, index() + 1)}>
                        <i class="fa-solid fa-arrow-down"></i>
                      </button>
                      <button type="button" title={tr().rename} aria-label={tr().rename} aria-pressed={editing() === commit.hash}
                        class={`${iconButton} ${editing() === commit.hash || messages()[commit.hash] !== undefined ? "bg-blue-600 text-white" : idleButton}`}
                        disabled={action() !== "pick" || running()}
                        onClick={() => setEditing(editing() === commit.hash ? null : commit.hash)}>
                        <i class="fa-solid fa-pen"></i>
                      </button>
                      <button type="button" title={tr().squash} aria-label={tr().squash} aria-pressed={action() === "fixup"}
                        class={`${iconButton} ${action() === "fixup" ? "bg-violet-600 text-white" : idleButton}`}
                        disabled={running()} onClick={() => setAction(commit.hash, "fixup")}>
                        <i class="fa-solid fa-compress"></i>
                      </button>
                      <button type="button" title={tr().drop} aria-label={tr().drop} aria-pressed={action() === "drop"}
                        class={`${iconButton} ${action() === "drop" ? "bg-red-600 text-white" : idleButton}`}
                        disabled={running()} onClick={() => setAction(commit.hash, "drop")}>
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    </div>
                    <Show when={showEditor()}>
                      <label class="mt-1.5 block pl-7 pr-1">
                        <Show when={members() > 1}>
                          <span class="mb-1 block text-[11px] font-semibold text-violet-600 dark:text-violet-300">
                            {tr().joined.replace("{{count}}", String(members()))}
                          </span>
                        </Show>
                        <textarea
                          class="h-20 w-full resize-y select-text rounded-lg border border-gray-300 bg-gray-50 p-2 font-mono text-xs outline-none focus:ring-2 focus:ring-blue-500/40 dark:border-gray-700 dark:bg-gray-900"
                          aria-label={tr().message}
                          value={finalMessage(commit)}
                          disabled={running()}
                          onInput={(event) => {
                            const text = event.currentTarget.value;
                            setMessages((previous) => ({ ...previous, [commit.hash]: text }));
                          }}
                        />
                      </label>
                    </Show>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>

        <Show when={rewritesPublished() && !blocked()}>
          <p class="border-t border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
            <i class="fa-solid fa-triangle-exclamation mr-1.5"></i>{tr().published_warning}
          </p>
        </Show>

        <div class="flex items-center gap-3 rounded-b-xl border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/40">
          <p class="min-w-0 flex-1 text-xs" classList={{ "font-semibold text-red-600 dark:text-red-400": !!blocked(), "text-gray-500 dark:text-gray-400": !blocked() }}>
            <Show when={plan()}>
              {blocked() || (firstChange() < 0
                ? tr().no_changes
                : tr().summary.replace("{{before}}", String(rows().length)).replace("{{after}}", String(resultCount())))}
            </Show>
          </p>
          <button
            type="button"
            class="rounded-lg px-4 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-200 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700"
            disabled={running() || firstChange() < 0}
            onClick={() => plan() && reset(plan()!)}
          >
            {tr().reset}
          </button>
          <button
            type="button"
            class="rounded-lg bg-blue-600 px-5 py-2 text-sm font-bold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canApply()}
            onClick={() => void apply()}
          >
            <i class={`fa-solid mr-2 ${running() ? "fa-circle-notch animate-spin" : "fa-check"}`}></i>{tr().apply}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
