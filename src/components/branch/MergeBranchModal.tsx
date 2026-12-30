import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { getMergePreview, type MergeMode, type MergePreview } from "../../services/gitService";

type Props = {
  open: boolean;
  repoPath: string;
  sourceBranch: string;
  targetBranch: string;
  onCancel: () => void;
  onConfirm: (mode: MergeMode, message?: string) => void;
};

export default function MergeBranchModal(props: Props) {
  const { t } = useApp();
  const tr = () => t("merge_options");
  const [mode, setMode] = createSignal<MergeMode>("default");
  const [preview, setPreview] = createSignal<MergePreview | null>(null);
  /** Texto digitado; `null` enquanto vale a mensagem sugerida. */
  const [typed, setTyped] = createSignal<string | null>(null);
  let request = 0;

  // Memos: cada atualização do repositório recria as props, e isso não é uma reabertura
  // (apagaria a mensagem que o usuário está digitando).
  const open = createMemo(() => props.open);
  const sourceBranch = createMemo(() => props.sourceBranch);
  const targetBranch = createMemo(() => props.targetBranch);

  createEffect(on([open, sourceBranch, targetBranch], async ([open, source, target]) => {
    const id = ++request;
    setPreview(null);
    if (!open) return;
    setMode("default");
    setTyped(null);
    try {
      const result = await getMergePreview(props.repoPath, source, target);
      if (id === request) setPreview(result);
    } catch (error) {
      // A prévia é só informativa: sem ela o merge continua disponível.
      console.warn("Não foi possível listar os commits do merge:", error);
    }
  }));

  const suggested = () => {
    const subjects = preview()?.subjects ?? [];
    if (mode() === "no-ff") {
      // Mesmo texto que o git usaria.
      const into = ["main", "master"].includes(props.targetBranch) ? "" : ` into ${props.targetBranch}`;
      return `Merge branch '${props.sourceBranch}'${into}`;
    }
    if (subjects.length === 1) return subjects[0];
    const list = [...subjects].reverse().map((subject) => `* ${subject}`).join("\n");
    return `Merge branch '${props.sourceBranch}'${list ? `\n\n${list}` : ""}`;
  };
  const message = () => typed() ?? suggested();
  const nothingToMerge = () => preview()?.subjects.length === 0;
  const canConfirm = () => mode() !== "squash" || !!message().trim();

  const summary = () => {
    const current = preview();
    if (!current) return "";
    if (nothingToMerge()) return tr().nothing;
    const count = current.subjects.length;
    return count === 1 ? tr().commit_one : tr().commit_many.replace("{{count}}", String(count));
  };

  const options = () => [
    {
      id: "default" as const,
      icon: "fa-solid fa-code-merge",
      title: tr().default_title,
      description: preview()?.fastForward ? tr().default_ff : tr().default_description,
    },
    { id: "no-ff" as const, icon: "fa-solid fa-code-branch", title: tr().no_ff_title, description: tr().no_ff_description },
    { id: "squash" as const, icon: "fa-solid fa-compress", title: tr().squash_title, description: tr().squash_description },
  ];

  const branchBox = (label: string, name: string, color: string) => (
    <div class="min-w-0 flex-1">
      <span class="mb-1 block text-[10px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">{label}</span>
      <div class="flex min-w-0 items-center gap-2 rounded-xl bg-white px-3 py-2 shadow-sm dark:bg-gray-800">
        <i class={`fa-solid fa-code-branch shrink-0 ${color}`}></i>
        <span class="truncate font-semibold text-gray-800 dark:text-gray-100" title={name}>{name}</span>
      </div>
    </div>
  );

  return (
    <Dialog
      open={props.open}
      title={tr().title}
      icon="fa-solid fa-code-merge"
      iconColor="text-blue-600 dark:text-blue-300"
      width="min(520px, 94vw)"
      panelClass="overflow-hidden"
      bodyClass="max-h-[calc(100vh-120px)] overflow-y-auto p-6"
      onClose={props.onCancel}
    >
      <div class="space-y-4">
        <div class="flex items-center gap-3 rounded-2xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/60">
          {branchBox(tr().source, props.sourceBranch, "text-blue-500")}
          <i class="fa-solid fa-arrow-right mt-5 shrink-0 text-lg text-blue-500" aria-hidden="true"></i>
          {branchBox(tr().target, props.targetBranch, "text-emerald-500")}
        </div>

        <p class="min-h-4 text-xs text-gray-500 dark:text-gray-400">{summary()} {tr().checkout_hint}</p>

        <div class="space-y-2" role="radiogroup" aria-label={tr().title}>
          <For each={options()}>
            {(option) => (
              <button
                type="button"
                role="radio"
                aria-checked={mode() === option.id}
                class="flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors"
                classList={{
                  "border-blue-500 bg-blue-50 dark:bg-blue-950/30": mode() === option.id,
                  "border-gray-200 hover:border-blue-300 dark:border-gray-700 dark:hover:border-blue-700": mode() !== option.id,
                }}
                onClick={() => setMode(option.id)}
              >
                <i class={`${option.icon} mt-0.5 w-4 shrink-0 text-center text-blue-500`}></i>
                <span class="min-w-0">
                  <span class="block text-sm font-semibold text-gray-800 dark:text-gray-100">{option.title}</span>
                  <span class="mt-0.5 block text-xs leading-5 text-gray-500 dark:text-gray-400">{option.description}</span>
                </span>
              </button>
            )}
          </For>
        </div>

        <Show when={mode() !== "default"}>
          <label class="block">
            <span class="mb-1 block text-xs font-semibold text-gray-600 dark:text-gray-300">{tr().message}</span>
            <textarea
              class="h-24 w-full resize-y rounded-lg border border-gray-300 bg-gray-50 p-2 font-mono text-xs text-gray-800 outline-none focus:ring-2 focus:ring-blue-500/40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              value={message()}
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
          </label>
        </Show>

        <div class="flex justify-end gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          <button
            type="button"
            onClick={props.onCancel}
            class="rounded-xl px-4 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            {t("common").cancel}
          </button>
          <button
            type="button"
            disabled={!canConfirm()}
            onClick={() => props.onConfirm(mode(), mode() === "default" ? undefined : message().trim())}
            class="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition-all hover:bg-blue-500 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <i class="fa-solid fa-code-merge mr-2"></i>
            {mode() === "squash" ? tr().confirm_squash : tr().confirm}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
