import { createEffect, createSignal, For, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { createStash } from "../../services/gitService";
import { notify } from "../../utils/notifications";
import { useLoading } from "../ui/LoadingContext";
import { useApp } from "../../context/AppContext";

export type CreateStashModalProps = {
  open: boolean;
  repoPath: string;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
};

/** O que vai para o stash. As três opções são mutuamente exclusivas no git. */
type StashMode = "all" | "keep_index" | "staged_only";

export default function CreateStashModal(props: CreateStashModalProps) {
  const [message, setMessage] = createSignal("");
  const [mode, setMode] = createSignal<StashMode>("all");
  const [includeUntracked, setIncludeUntracked] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const { showLoading, hideLoading } = useLoading();
  const { t } = useApp();
  let messageInput: HTMLInputElement | undefined;

  createEffect(() => {
    if (props.open) {
      setMessage("");
      setMode("all");
      setIncludeUntracked(true);
      queueMicrotask(() => messageInput?.focus());
    }
  });

  // `git stash push --staged` não aceita `--include-untracked`.
  const untrackedAllowed = () => mode() !== "staged_only";

  const modes = (): { value: StashMode; icon: string; title: string; description: string }[] => [
    { value: "all", icon: "fa-solid fa-layer-group", title: t("stash").mode_all, description: t("stash").mode_all_desc },
    { value: "keep_index", icon: "fa-solid fa-thumbtack", title: t("stash").keep_index, description: t("stash").mode_keep_index_desc },
    { value: "staged_only", icon: "fa-solid fa-circle-check", title: t("stash").staged_only, description: t("stash").mode_staged_only_desc },
  ];

  const submit = async () => {
    if (saving()) return;
    setSaving(true);
    showLoading(t("stash").create_title);
    try {
      await createStash(
        props.repoPath,
        message(),
        untrackedAllowed() && includeUntracked(),
        mode() === "keep_index",
        mode() === "staged_only",
      );
      notify.success(t("common").success, t("stash").create);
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
  };

  return (
    <Dialog
      open={props.open}
      title={t("stash").create_title}
      icon="fa-solid fa-box-archive"
      iconColor="text-purple-600 dark:text-purple-300"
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
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{t("stash").message}</span>
            <input
              ref={messageInput}
              class="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900/60 px-3 py-2 text-sm placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-500 transition-colors"
              value={message()}
              placeholder={t("stash").message_placeholder}
              onInput={(event) => setMessage(event.currentTarget.value)}
              disabled={saving()}
            />
          </label>

          <fieldset class="flex flex-col gap-2" disabled={saving()}>
            <legend class="mb-1.5 text-sm font-medium text-gray-900 dark:text-gray-100">{t("stash").mode_label}</legend>
            <For each={modes()}>
              {(option) => (
                <label
                  class="group flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors"
                  classList={{
                    "border-purple-500 bg-purple-500/5 dark:bg-purple-500/10": mode() === option.value,
                    "border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600": mode() !== option.value,
                  }}
                >
                  <input
                    type="radio"
                    name="stash-mode"
                    class="sr-only"
                    value={option.value}
                    checked={mode() === option.value}
                    onChange={() => setMode(option.value)}
                  />
                  <span
                    class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm transition-colors"
                    classList={{
                      "bg-purple-500 text-white": mode() === option.value,
                      "bg-gray-100 text-gray-500 dark:bg-gray-700/70 dark:text-gray-400": mode() !== option.value,
                    }}
                  >
                    <i class={option.icon}></i>
                  </span>
                  <span class="min-w-0">
                    <span class="block text-sm font-semibold text-gray-900 dark:text-gray-100">{option.title}</span>
                    <span class="block text-xs leading-relaxed text-gray-500 dark:text-gray-400">{option.description}</span>
                  </span>
                </label>
              )}
            </For>
          </fieldset>

          <label
            class="flex items-start justify-between gap-4"
            classList={{ "cursor-pointer": untrackedAllowed(), "opacity-60": !untrackedAllowed() }}
          >
            <span class="min-w-0">
              <span class="block text-sm font-medium text-gray-900 dark:text-gray-100">{t("stash").include_untracked}</span>
              <span class="block text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                {untrackedAllowed() ? t("stash").include_untracked_desc : t("stash").include_untracked_unavailable}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              class="peer sr-only"
              checked={untrackedAllowed() && includeUntracked()}
              onChange={(event) => setIncludeUntracked(event.currentTarget.checked)}
              disabled={saving() || !untrackedAllowed()}
            />
            <span
              aria-hidden="true"
              class="relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-purple-500/50"
              classList={{
                "bg-purple-500": untrackedAllowed() && includeUntracked(),
                "bg-gray-300 dark:bg-gray-600": !(untrackedAllowed() && includeUntracked()),
              }}
            >
              <span
                class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform"
                classList={{ "translate-x-4": untrackedAllowed() && includeUntracked() }}
              />
            </span>
          </label>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-gray-200 dark:border-gray-700 px-6 py-4">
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
            disabled={saving()}
          >
            <Show when={saving()} fallback={<i class="fa-solid fa-box-archive"></i>}>
              <i class="fa-solid fa-circle-notch animate-spin"></i>
            </Show>
            {t("stash").create}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
