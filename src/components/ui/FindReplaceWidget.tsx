import { createEffect, Show } from "solid-js";
import { useApp } from "../../context/AppContext";
import type { FindOptions } from "../../utils/findMatches";

type Props = {
  query: string;
  replacement: string;
  options: FindOptions;
  showReplace: boolean;
  total: number;
  /** Índice (base 0) do resultado atual, ou -1. */
  current: number;
  limited: boolean;
  error: string | null;
  /** Muda a cada Ctrl+F / Ctrl+H para devolver o foco ao campo certo. */
  focusToken: number;
  replaceRef?: (el: HTMLInputElement) => void;
  onQuery: (value: string) => void;
  onReplacement: (value: string) => void;
  onOptions: (options: FindOptions) => void;
  onToggleReplace: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onReplace: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
};

const iconButton =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded text-[11px] text-gray-500 hover:bg-gray-200 hover:text-gray-800 disabled:opacity-40 disabled:hover:bg-transparent dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100";

/** Barra de busca/substituição flutuante, no estilo do VS Code. */
export function FindReplaceWidget(props: Props) {
  const { t } = useApp();
  let findInput: HTMLInputElement | undefined;
  let replaceInput: HTMLInputElement | undefined;

  createEffect(() => {
    props.focusToken;
    queueMicrotask(() => {
      const target = props.showReplace && props.query ? replaceInput : findInput;
      target?.focus();
      target?.select();
    });
  });

  const toggle = (key: keyof FindOptions) => props.onOptions({ ...props.options, [key]: !props.options[key] });

  const optionButton = (key: keyof FindOptions, label: string, title: string) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={props.options[key]}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => toggle(key)}
      class="flex h-5 min-w-[22px] items-center justify-center rounded px-1 font-mono text-[11px] transition-colors"
      classList={{
        "bg-blue-500/20 text-blue-600 ring-1 ring-blue-500/60 dark:text-blue-300": props.options[key],
        "text-gray-500 hover:bg-gray-200 dark:text-gray-400 dark:hover:bg-gray-700": !props.options[key],
      }}
    >
      {label}
    </button>
  );

  const status = () => {
    if (props.error) return t("editor").find_invalid_regex;
    if (!props.query) return "";
    if (props.total === 0) return t("editor").find_no_results;
    const position = props.current >= 0 ? props.current + 1 : "?";
    return `${position} ${t("editor").find_of} ${props.total}${props.limited ? "+" : ""}`;
  };

  const onFindKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) props.onPrevious();
      else props.onNext();
    } else if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
    }
  };

  const onReplaceKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if ((event.ctrlKey || event.metaKey) && event.altKey) props.onReplaceAll();
      else props.onReplace();
    } else if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
    }
  };

  const inputClass =
    "h-7 w-full min-w-0 rounded border bg-white px-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none dark:bg-gray-900 dark:text-gray-100 dark:placeholder-gray-500";

  return (
    <div
      role="search"
      class="absolute right-4 top-2 z-30 flex w-[min(460px,calc(100%-2rem))] gap-1 rounded-lg border border-gray-200 bg-gray-50/95 p-1.5 shadow-lg backdrop-blur dark:border-gray-700 dark:bg-gray-800/95"
    >
      <button
        type="button"
        class={`${iconButton} self-stretch h-auto`}
        title={t("editor").find_toggle_replace}
        aria-label={t("editor").find_toggle_replace}
        aria-expanded={props.showReplace}
        onClick={props.onToggleReplace}
      >
        <i class={`fa-solid fa-chevron-right transition-transform ${props.showReplace ? "rotate-90" : ""}`}></i>
      </button>

      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex items-center gap-1">
          <div
            class="flex min-w-0 flex-1 items-center rounded"
            classList={{ "ring-1 ring-red-500": !!props.error }}
          >
            <div class="relative flex min-w-0 flex-1 items-center">
              <input
                ref={findInput}
                class={`${inputClass} pr-[76px] ${props.error ? "border-red-500" : "border-gray-300 focus:border-blue-500 dark:border-gray-600"}`}
                placeholder={t("editor").find_placeholder}
                aria-label={t("editor").find_placeholder}
                value={props.query}
                spellcheck={false}
                onInput={(event) => props.onQuery(event.currentTarget.value)}
                onKeyDown={onFindKeyDown}
              />
              <div class="absolute right-1 flex items-center gap-0.5">
                {optionButton("caseSensitive", "Aa", t("editor").find_match_case)}
                {optionButton("wholeWord", "ab", t("editor").find_whole_word)}
                {optionButton("regex", ".*", t("editor").find_regex)}
              </div>
            </div>
          </div>
          <span
            class="w-[74px] shrink-0 truncate text-center text-[11px]"
            classList={{
              "text-red-500": !!props.error || (!!props.query && props.total === 0),
              "text-gray-500 dark:text-gray-400": !props.error && (props.total > 0 || !props.query),
            }}
            title={props.error ?? undefined}
            aria-live="polite"
          >
            {status()}
          </span>
          <button type="button" class={iconButton} onClick={props.onPrevious} disabled={props.total === 0}
            title={t("editor").find_previous} aria-label={t("editor").find_previous}>
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" class={iconButton} onClick={props.onNext} disabled={props.total === 0}
            title={t("editor").find_next} aria-label={t("editor").find_next}>
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" class={iconButton} onClick={props.onClose}
            title={t("editor").find_close} aria-label={t("editor").find_close}>
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <Show when={props.showReplace}>
          <div class="flex items-center gap-1">
            <input
              ref={(el) => {
                replaceInput = el;
                props.replaceRef?.(el);
              }}
              class={`${inputClass} flex-1 border-gray-300 focus:border-blue-500 dark:border-gray-600`}
              placeholder={t("editor").replace_placeholder}
              aria-label={t("editor").replace_placeholder}
              value={props.replacement}
              spellcheck={false}
              onInput={(event) => props.onReplacement(event.currentTarget.value)}
              onKeyDown={onReplaceKeyDown}
            />
            <button type="button" class={iconButton} onClick={props.onReplace} disabled={props.total === 0}
              title={t("editor").replace_one} aria-label={t("editor").replace_one}>
              <i class="fa-solid fa-right-left"></i>
            </button>
            <button type="button" class={`${iconButton} w-auto px-1.5 gap-1`} onClick={props.onReplaceAll} disabled={props.total === 0}
              title={t("editor").replace_all} aria-label={t("editor").replace_all}>
              <i class="fa-solid fa-right-left"></i><span class="text-[10px] font-semibold">{t("editor").replace_all_short}</span>
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}
