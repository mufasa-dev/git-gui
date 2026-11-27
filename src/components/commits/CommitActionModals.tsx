import { createEffect, createSignal, For, JSX, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { notify } from "../../utils/notifications";
import { cherryPick, cherryPickAbort, createBranch } from "../../services/gitService";
import { formatContributorName } from "../../utils/user";

/** Dados mínimos de um commit para as ações (vem da lista ou dos detalhes). */
export type CommitActionTarget = {
  hash: string;
  subject: string;
  author?: string;
  /** Hashes dos pais. Mais de um = commit de merge. */
  parents?: string[];
};

const inputClass =
  "w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2.5 text-sm text-gray-800 outline-none transition-all placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 dark:border-gray-600 dark:bg-gray-900/50 dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-gray-900";

const cancelButtonClass =
  "rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:border-red-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:border-red-500 dark:hover:bg-red-950/20 dark:hover:text-red-400";

const optionClass =
  "flex cursor-pointer items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-gray-700 dark:bg-gray-900/40 dark:hover:border-blue-700 dark:hover:bg-blue-950/20";

/** Cartão compacto com o commit alvo (hash + mensagem + autor). */
function CommitCard(props: { commit: CommitActionTarget; accent: "blue" | "violet" }) {
  return (
    <div class="flex min-w-0 items-center gap-3 rounded-xl border border-gray-200 bg-white/70 px-3 py-2.5 dark:border-gray-700 dark:bg-gray-900/40">
      <span
        class="shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold"
        classList={{
          "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300": props.accent === "blue",
          "bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300": props.accent === "violet",
        }}
      >
        {props.commit.hash.slice(0, 8)}
      </span>
      <div class="min-w-0 flex-1">
        <div class="truncate text-sm font-semibold text-gray-800 dark:text-gray-100" title={props.commit.subject}>
          {props.commit.subject}
        </div>
        <Show when={props.commit.author}>
          <div class="truncate text-[11px] text-gray-500 dark:text-gray-400">{formatContributorName(props.commit.author!)}</div>
        </Show>
      </div>
      <Show when={(props.commit.parents?.length ?? 0) > 1}>
        <span class="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
          merge
        </span>
      </Show>
    </div>
  );
}

function Hero(props: { icon: string; color: "blue" | "violet"; title: string; description: string; children?: JSX.Element }) {
  return (
    <div
      class="relative overflow-hidden border-b border-gray-200 px-6 py-5 dark:border-gray-700"
      classList={{
        "bg-gradient-to-br from-blue-50 via-white to-indigo-50 dark:from-blue-950/40 dark:via-gray-800 dark:to-indigo-950/30": props.color === "blue",
        "bg-gradient-to-br from-violet-50 via-white to-fuchsia-50 dark:from-violet-950/40 dark:via-gray-800 dark:to-fuchsia-950/30": props.color === "violet",
      }}
    >
      <div
        class="absolute -right-8 -top-10 h-32 w-32 rounded-full blur-2xl"
        classList={{ "bg-blue-500/10": props.color === "blue", "bg-violet-500/10": props.color === "violet" }}
      ></div>
      <div class="relative flex items-start gap-4">
        <div
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border shadow-sm"
          classList={{
            "border-blue-200 bg-blue-100 text-blue-600 dark:border-blue-800 dark:bg-blue-900/50 dark:text-blue-300": props.color === "blue",
            "border-violet-200 bg-violet-100 text-violet-600 dark:border-violet-800 dark:bg-violet-900/50 dark:text-violet-300": props.color === "violet",
          }}
        >
          <i class={`${props.icon} text-lg`}></i>
        </div>
        <div class="min-w-0 flex-1">
          <p
            class="text-[10px] font-bold uppercase tracking-[0.18em]"
            classList={{ "text-blue-600 dark:text-blue-300": props.color === "blue", "text-violet-600 dark:text-violet-300": props.color === "violet" }}
          >
            {props.title}
          </p>
          <p class="mt-1 text-sm leading-5 text-gray-600 dark:text-gray-300">{props.description}</p>
        </div>
      </div>
      <Show when={props.children}>
        <div class="relative mt-4">{props.children}</div>
      </Show>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Criar branch a partir de um commit
// ---------------------------------------------------------------------------

type CreateBranchProps = {
  repoPath: string;
  commit: CommitActionTarget | null;
  onClose: () => void;
  onCreated: (branchName: string, checkedOut: boolean) => Promise<void> | void;
};

const BRANCH_TYPES = [
  { value: "branch", label: "Branch", icon: "fa-solid fa-code-branch" },
  { value: "feature", label: "Feature", icon: "fa-solid fa-lightbulb" },
  { value: "hotfix", label: "Hotfix", icon: "fa-solid fa-bug" },
  { value: "release", label: "Release", icon: "fa-solid fa-rocket" },
];

export function CreateBranchFromCommitModal(props: CreateBranchProps) {
  const { t } = useApp();
  const tr = () => t("commit_actions");
  const [name, setName] = createSignal("");
  const [type, setType] = createSignal("branch");
  const [checkout, setCheckout] = createSignal(true);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    if (props.commit) {
      setName("");
      setType("branch");
      setCheckout(true);
    }
  });

  const fullName = () => (type() === "branch" ? name() : `${type()}/${name()}`);

  const submit = async () => {
    const commit = props.commit;
    if (!commit || saving()) return;
    if (!name().trim()) {
      notify.error(tr().create_branch, tr().branch_name_required);
      return;
    }
    setSaving(true);
    try {
      const created = await createBranch(name().trim(), type(), checkout(), commit.hash, props.repoPath);
      notify.success(tr().create_branch, tr().branch_created.replace("{{branch}}", created || fullName()));
      props.onClose();
      await props.onCreated(created || fullName(), checkout());
    } catch (error) {
      notify.error(tr().create_branch, String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(props.commit)}
      title={tr().create_branch}
      icon="fa-solid fa-code-branch"
      iconColor="text-blue-600 dark:text-blue-300"
      onClose={() => !saving() && props.onClose()}
      width="min(520px, 92vw)"
      bodyClass="p-0"
    >
      <Show when={props.commit}>
        {(commit) => (
          <div class="rounded-b-xl text-gray-700 dark:text-gray-200">
            <Hero icon="fa-solid fa-code-branch" color="blue" title={tr().create_branch} description={tr().create_branch_description}>
              <CommitCard commit={commit()} accent="blue" />
            </Hero>

            <div class="space-y-5 p-6">
              <div class="space-y-2">
                <label class="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-600 dark:text-gray-300">
                  <i class="fa-solid fa-layer-group text-blue-500"></i>
                  {t("common").type}
                </label>
                <div class="grid grid-cols-4 gap-2">
                  <For each={BRANCH_TYPES}>
                    {(option) => (
                      <button
                        type="button"
                        class="flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-semibold transition-all"
                        classList={{
                          "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-500/20 dark:bg-blue-950/40 dark:text-blue-300": type() === option.value,
                          "border-gray-200 bg-gray-50 text-gray-600 hover:border-blue-300 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300": type() !== option.value,
                        }}
                        onClick={() => setType(option.value)}
                        disabled={saving()}
                      >
                        <i class={option.icon}></i>
                        {option.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="space-y-2">
                <label class="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-600 dark:text-gray-300">
                  <i class="fa-solid fa-pen-to-square text-blue-500"></i>
                  {t("git").name_branch}
                </label>
                <input
                  type="text"
                  class={inputClass}
                  placeholder={t("common").example + ": hotfix-login"}
                  value={name()}
                  disabled={saving()}
                  autofocus
                  onInput={(e) => {
                    const sanitized = e.currentTarget.value.replace(/\s/g, "_").replace(/[~^:?*\[\\]/g, "");
                    e.currentTarget.value = sanitized;
                    setName(sanitized);
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
                />
                <Show when={name()}>
                  <div class="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <i class="fa-solid fa-arrow-turn-up rotate-90 text-[10px]"></i>
                    <span class="font-mono font-semibold text-blue-600 dark:text-blue-300">{fullName()}</span>
                    <span>←</span>
                    <span class="font-mono">{commit().hash.slice(0, 8)}</span>
                  </div>
                </Show>
              </div>

              <label class={optionClass}>
                <input
                  type="checkbox"
                  class="h-4 w-4 cursor-pointer accent-blue-600"
                  checked={checkout()}
                  disabled={saving()}
                  onChange={(e) => setCheckout(e.currentTarget.checked)}
                />
                <span class="flex-1">
                  <span class="block text-sm font-semibold text-gray-800 dark:text-gray-100">{t("git").checkout_new_branch}</span>
                  <span class="block text-xs text-gray-500 dark:text-gray-400">{t("git").checkout_new_branch_description}</span>
                </span>
                <i class="fa-solid fa-arrow-right-to-bracket text-blue-500"></i>
              </label>
            </div>

            <div class="flex items-center justify-end gap-3 border-t border-gray-200 bg-gray-50 px-6 py-4 dark:border-gray-700 dark:bg-gray-900/40">
              <button type="button" class={cancelButtonClass} onClick={props.onClose} disabled={saving()}>
                {t("common").cancel}
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition-all hover:bg-blue-500 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={submit}
                disabled={saving() || !name().trim()}
              >
                <i class={saving() ? "fa-solid fa-spinner animate-spin" : "fa-solid fa-code-branch"}></i>
                {t("git").create_branch}
              </button>
            </div>
          </div>
        )}
      </Show>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Cherry-pick
// ---------------------------------------------------------------------------

type CherryPickProps = {
  repoPath: string;
  /** Branch onde o commit será aplicado (a branch em checkout). */
  currentBranch: string;
  commit: CommitActionTarget | null;
  onClose: () => void;
  /** Chamado quando o repositório mudou (aplicado, conflito ou abortado). */
  onChanged: () => Promise<void> | void;
  /** Leva o usuário para a tela de Alterações para resolver os conflitos. */
  onResolveConflicts: () => void;
};

export function CherryPickModal(props: CherryPickProps) {
  const { t } = useApp();
  const tr = () => t("commit_actions");
  const [recordOrigin, setRecordOrigin] = createSignal(false);
  const [noCommit, setNoCommit] = createSignal(false);
  const [mainline, setMainline] = createSignal(1);
  const [running, setRunning] = createSignal(false);
  const [conflicts, setConflicts] = createSignal<string[] | null>(null);

  createEffect(() => {
    if (props.commit) {
      setRecordOrigin(false);
      setNoCommit(false);
      setMainline(1);
      setConflicts(null);
    }
  });

  const isMerge = () => (props.commit?.parents?.length ?? 0) > 1;

  const run = async () => {
    const commit = props.commit;
    if (!commit || running()) return;
    setRunning(true);
    try {
      const result = await cherryPick(props.repoPath, commit.hash, {
        recordOrigin: recordOrigin(),
        noCommit: noCommit(),
        mainline: isMerge() ? mainline() : undefined,
      });
      if (result.status === "applied") {
        notify.success(
          tr().cherry_pick,
          (noCommit() ? tr().cherry_pick_staged : tr().cherry_pick_done)
            .replace("{{hash}}", commit.hash.slice(0, 8))
            .replace("{{branch}}", props.currentBranch),
        );
        props.onClose();
        await props.onChanged();
      } else if (result.status === "empty") {
        notify.info(tr().cherry_pick, tr().cherry_pick_empty.replace("{{branch}}", props.currentBranch));
        props.onClose();
      } else {
        setConflicts(result.conflicted_files);
        await props.onChanged();
      }
    } catch (error) {
      notify.error(tr().cherry_pick, String(error));
    } finally {
      setRunning(false);
    }
  };

  const abort = async () => {
    setRunning(true);
    try {
      await cherryPickAbort(props.repoPath);
      notify.info(tr().cherry_pick, tr().cherry_pick_aborted);
      props.onClose();
      await props.onChanged();
    } catch (error) {
      notify.error(tr().cherry_pick, String(error));
    } finally {
      setRunning(false);
    }
  };

  const resolve = () => {
    props.onClose();
    props.onResolveConflicts();
  };

  return (
    <Dialog
      open={Boolean(props.commit)}
      title={tr().cherry_pick}
      icon="fa-solid fa-wand-magic-sparkles"
      iconColor="text-violet-600 dark:text-violet-300"
      onClose={() => !running() && (conflicts() ? resolve() : props.onClose())}
      width="min(540px, 92vw)"
      bodyClass="p-0"
    >
      <Show when={props.commit}>
        {(commit) => (
          <div class="rounded-b-xl text-gray-700 dark:text-gray-200">
            <Hero icon="fa-solid fa-wand-magic-sparkles" color="violet" title={tr().cherry_pick} description={tr().cherry_pick_description}>
              <CommitCard commit={commit()} accent="violet" />
              <div class="mt-2 flex items-center justify-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <i class="fa-solid fa-arrow-down"></i>
                <span>{tr().apply_on}</span>
                <span class="inline-flex items-center gap-1 rounded-full border border-green-300 bg-green-50 px-2 py-0.5 font-semibold text-green-700 dark:border-green-800 dark:bg-green-950/30 dark:text-green-300">
                  <i class="fa-solid fa-code-branch text-[10px]"></i>
                  {props.currentBranch}
                </span>
              </div>
            </Hero>

            <Show
              when={!conflicts()}
              fallback={
                <div class="space-y-3 p-6">
                  <div class="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/30">
                    <i class="fa-solid fa-triangle-exclamation mt-0.5 text-amber-500"></i>
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-amber-800 dark:text-amber-200">{tr().conflict_title}</div>
                      <div class="text-xs text-amber-700 dark:text-amber-300/80">{tr().conflict_description}</div>
                    </div>
                  </div>
                  <Show when={(conflicts() ?? []).length > 0}>
                    <ul class="max-h-40 overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 py-1 font-mono text-xs dark:border-gray-700 dark:bg-gray-900/40">
                      <For each={conflicts() ?? []}>
                        {(file) => (
                          <li class="flex items-center gap-2 px-3 py-1 text-red-600 dark:text-red-300">
                            <i class="fa-solid fa-code-merge text-[10px]"></i>
                            <span class="truncate" title={file}>{file}</span>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </div>
              }
            >
              <div class="space-y-3 p-6">
                <Show when={isMerge()}>
                  <div class="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 dark:border-amber-900/60 dark:bg-amber-950/20">
                    <div class="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                      <i class="fa-solid fa-code-merge mr-1.5"></i>{tr().mainline_title}
                    </div>
                    <div class="text-xs text-gray-600 dark:text-gray-400">{tr().mainline_description}</div>
                    <div class="flex flex-wrap gap-2">
                      <For each={commit().parents ?? []}>
                        {(parent, i) => (
                          <button
                            type="button"
                            class="rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-all"
                            classList={{
                              "border-violet-500 bg-violet-50 text-violet-700 ring-2 ring-violet-500/20 dark:bg-violet-950/40 dark:text-violet-300": mainline() === i() + 1,
                              "border-gray-200 bg-white text-gray-600 hover:border-violet-300 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300": mainline() !== i() + 1,
                            }}
                            onClick={() => setMainline(i() + 1)}
                          >
                            {i() + 1} · {parent.slice(0, 8)}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <label class={optionClass}>
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer accent-violet-600"
                    checked={noCommit()}
                    disabled={running()}
                    onChange={(e) => setNoCommit(e.currentTarget.checked)}
                  />
                  <span class="flex-1">
                    <span class="block text-sm font-semibold text-gray-800 dark:text-gray-100">{tr().no_commit}</span>
                    <span class="block text-xs text-gray-500 dark:text-gray-400">{tr().no_commit_description}</span>
                  </span>
                  <i class="fa-solid fa-layer-group text-violet-500"></i>
                </label>

                <label class={optionClass} classList={{ "opacity-50 pointer-events-none": noCommit() }}>
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer accent-violet-600"
                    checked={recordOrigin() && !noCommit()}
                    disabled={running() || noCommit()}
                    onChange={(e) => setRecordOrigin(e.currentTarget.checked)}
                  />
                  <span class="flex-1">
                    <span class="block text-sm font-semibold text-gray-800 dark:text-gray-100">{tr().record_origin}</span>
                    <span class="block text-xs text-gray-500 dark:text-gray-400">{tr().record_origin_description}</span>
                  </span>
                  <i class="fa-solid fa-link text-violet-500"></i>
                </label>
              </div>
            </Show>

            <div class="flex items-center justify-end gap-3 border-t border-gray-200 bg-gray-50 px-6 py-4 dark:border-gray-700 dark:bg-gray-900/40">
              <Show
                when={!conflicts()}
                fallback={
                  <>
                    <button type="button" class={cancelButtonClass} onClick={abort} disabled={running()}>
                      <i class={running() ? "fa-solid fa-spinner animate-spin mr-1.5" : "fa-solid fa-rotate-left mr-1.5"}></i>
                      {tr().abort}
                    </button>
                    <button
                      type="button"
                      class="flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-2 text-sm font-bold text-white shadow-sm transition-all hover:bg-amber-400 active:scale-[0.98] disabled:opacity-50"
                      onClick={resolve}
                      disabled={running()}
                    >
                      <i class="fa-solid fa-screwdriver-wrench"></i>
                      {tr().resolve_conflicts}
                    </button>
                  </>
                }
              >
                <button type="button" class={cancelButtonClass} onClick={props.onClose} disabled={running()}>
                  {t("common").cancel}
                </button>
                <button
                  type="button"
                  class="flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-5 py-2 text-sm font-bold text-white shadow-sm transition-all hover:bg-violet-500 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={run}
                  disabled={running()}
                >
                  <i class={running() ? "fa-solid fa-spinner animate-spin" : "fa-solid fa-wand-magic-sparkles"}></i>
                  {tr().apply}
                </button>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </Dialog>
  );
}
