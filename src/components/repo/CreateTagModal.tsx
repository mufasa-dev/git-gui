import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { createTag } from "../../services/gitService";
import { TagKind } from "../../models/Tag.model";
import { notify } from "../../utils/notifications";
import { useLoading } from "../ui/LoadingContext";
import { useApp } from "../../context/AppContext";

export type CreateTagModalProps = {
  open: boolean;
  repoPath: string;
  targetCommit: string;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
};

/**
 * Regras do `git check-ref-format` que valem para nomes de tag. Validar aqui
 * evita mandar ao git um nome que ele vai recusar com uma mensagem obscura.
 */
function tagNameProblem(name: string): "spaces" | "chars" | "shape" | null {
  if (/\s/.test(name)) return "spaces";
  if (/[~^:?*[\\\x00-\x1f\x7f]/.test(name) || name.includes("..") || name.includes("@{") || name.includes("//")) return "chars";
  if (
    name === "@" ||
    name.startsWith("-") ||
    name.startsWith("/") ||
    name.endsWith("/") ||
    name.endsWith(".") ||
    name.endsWith(".lock") ||
    name.split("/").some((part) => part.startsWith("."))
  ) {
    return "shape";
  }
  return null;
}

export default function CreateTagModal(props: CreateTagModalProps) {
  const [name, setName] = createSignal("");
  const [kind, setKind] = createSignal<TagKind>("annotated");
  const [message, setMessage] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const { showLoading, hideLoading } = useLoading();
  const { t } = useApp();
  let nameInput: HTMLInputElement | undefined;

  createEffect(() => {
    if (props.open) {
      setName("");
      setKind("annotated");
      setMessage("");
      setCopied(false);
      queueMicrotask(() => nameInput?.focus());
    }
  });

  const trimmedName = () => name().trim();
  const nameProblem = createMemo(() => (trimmedName() ? tagNameProblem(trimmedName()) : null));
  const nameError = () => {
    const problem = nameProblem();
    if (problem === "spaces") return t("tag").invalid_name_spaces;
    if (problem === "chars") return t("tag").invalid_name_chars;
    if (problem === "shape") return t("tag").invalid_name_shape;
    return null;
  };
  const canSubmit = () =>
    !saving() && !!trimmedName() && !nameProblem() && (kind() === "lightweight" || !!message().trim());

  const kinds = (): { value: TagKind; title: string; description: string }[] => [
    { value: "annotated", title: t("tag").annotated, description: t("tag").annotated_desc },
    { value: "lightweight", title: t("tag").lightweight, description: t("tag").lightweight_desc },
  ];
  const selectedKind = () => kinds().find((item) => item.value === kind());

  const copyHash = async () => {
    try {
      await navigator.clipboard.writeText(props.targetCommit);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Sem acesso à área de transferência: o hash continua visível.
    }
  };

  const submit = async () => {
    if (!trimmedName()) {
      notify.error(t("common").error, t("tag").name);
      nameInput?.focus();
      return;
    }
    if (nameProblem()) {
      nameInput?.focus();
      return;
    }
    if (kind() === "annotated" && !message().trim()) {
      notify.error(t("common").error, t("tag").annotated_requires_message);
      return;
    }
    if (saving()) return;

    setSaving(true);
    showLoading(t("tag").create_title);
    try {
      await createTag(props.repoPath, trimmedName(), props.targetCommit, kind(), message());
      notify.success(t("common").success, t("tag").create);
      props.onClose();
      await props.onCreated();
    } catch (error) {
      notify.error(t("common").error, String(error));
    } finally {
      setSaving(false);
      hideLoading();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !saving()) props.onClose();
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <Dialog
      open={props.open}
      title={t("tag").create_title}
      icon="fa-solid fa-tag"
      iconColor="text-amber-600 dark:text-amber-300"
      width="480px"
      panelClass="max-w-[calc(100vw-2rem)]"
      bodyClass="p-0"
      onClose={props.onClose}
    >
      <form
        class="text-gray-700 dark:text-gray-200"
        onKeyDown={onKeyDown}
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        <div class="px-6 pt-5 pb-6 flex flex-col gap-5">
          <div class="flex items-center justify-between gap-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 px-3.5 py-2.5">
            <div class="flex min-w-0 items-center gap-2.5 text-sm">
              <i class="fa-solid fa-code-commit text-amber-500"></i>
              <span class="text-gray-500 dark:text-gray-400">{t("tag").target_commit}</span>
              <span class="font-mono text-gray-900 dark:text-gray-100">{props.targetCommit.slice(0, 12)}</span>
            </div>
            <button
              type="button"
              onClick={copyHash}
              title={t("tag").copy_hash}
              aria-label={t("tag").copy_hash}
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-200 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              <i class={copied() ? "fa-solid fa-check text-green-500" : "fa-regular fa-copy"}></i>
            </button>
          </div>

          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{t("tag").name}</span>
            <div class="relative">
              <i class="fa-solid fa-tag pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"></i>
              <input
                ref={nameInput}
                class="w-full rounded-lg border bg-white dark:bg-gray-900/60 pl-8 pr-3 py-2 font-mono text-sm placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 transition-colors"
                classList={{
                  "border-red-500 focus:ring-red-500/30 focus:border-red-500": !!nameError(),
                  "border-gray-300 dark:border-gray-600 focus:ring-amber-500/40 focus:border-amber-500": !nameError(),
                }}
                value={name()}
                placeholder={t("tag").name_placeholder}
                spellcheck={false}
                autocomplete="off"
                aria-invalid={!!nameError()}
                onInput={(event) => setName(event.currentTarget.value)}
                disabled={saving()}
              />
            </div>
            <Show when={nameError()}>
              <span class="flex items-center gap-1.5 text-xs text-red-500">
                <i class="fa-solid fa-circle-exclamation"></i>{nameError()}
              </span>
            </Show>
          </label>

          <div class="flex flex-col gap-1.5">
            <span id="tag-kind-label" class="text-sm font-medium text-gray-900 dark:text-gray-100">{t("tag").kind}</span>
            <div role="radiogroup" aria-labelledby="tag-kind-label" class="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 dark:bg-gray-900/60 p-1">
              <For each={kinds()}>
                {(option) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={kind() === option.value}
                    onClick={() => setKind(option.value)}
                    disabled={saving()}
                    class="rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500"
                    classList={{
                      "bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white": kind() === option.value,
                      "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200": kind() !== option.value,
                    }}
                  >
                    {option.title}
                  </button>
                )}
              </For>
            </div>
            <span class="text-xs leading-relaxed text-gray-500 dark:text-gray-400">{selectedKind()?.description}</span>
          </div>

          <Show when={kind() === "annotated"}>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{t("tag").message}</span>
              <textarea
                class="w-full min-h-[96px] resize-y rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900/60 px-3 py-2 text-sm placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500 transition-colors"
                value={message()}
                placeholder={t("tag").message_placeholder}
                onInput={(event) => setMessage(event.currentTarget.value)}
                disabled={saving()}
              />
            </label>
          </Show>
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-gray-200 dark:border-gray-700 px-6 py-4">
          <span class="hidden sm:block text-xs text-gray-400">{t("tag").shortcut_hint}</span>
          <div class="flex items-center gap-2 ml-auto">
            <button
              type="button"
              class="rounded-lg px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/60 transition-colors"
              onClick={props.onClose}
              disabled={saving()}
            >
              {t("common").cancel}
            </button>
            <button
              type="submit"
              class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              disabled={!canSubmit()}
            >
              <Show when={saving()} fallback={<i class="fa-solid fa-tag"></i>}>
                <i class="fa-solid fa-circle-notch animate-spin"></i>
              </Show>
              {t("tag").create}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
