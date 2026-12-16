import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import FileIcon from "../ui/FileIcon";
import { cancelSearch, CodeSearchMatch, searchInFiles } from "../../services/searchService";
import { buildSearchRegex, countMatches, splitMatches } from "../../utils/codeSearch";

type Props = {
  repoPath: string;
  branch: string;
  isWorktree: boolean;
  /** Muda para focar o campo (atalho Ctrl+Shift+F ou troca de aba). */
  focusNonce: number;
  selected: { path: string; line: number } | null;
  onOpenMatch: (path: string, line: number, regex: RegExp | null) => void;
  t: any;
};

type FileGroup = {
  path: string;
  name: string;
  folder: string;
  matches: CodeSearchMatch[];
  count: number;
};

const OPTIONS_KEY = "code-search-options";
const SEARCH_DELAY = 300;
const PREVIEW_LEAD = 24;

function readStoredOptions() {
  try {
    const raw = localStorage.getItem(OPTIONS_KEY);
    if (raw) return JSON.parse(raw) as Partial<Record<"caseSensitive" | "wholeWord" | "regex" | "showDetails", boolean>>;
  } catch { /* armazenamento indisponível */ }
  return {};
}

/** Botão de opção dentro do campo (Aa, ab, .*), no estilo do VS Code. */
function OptionToggle(props: { active: boolean; title: string; onClick: () => void; children: any }) {
  return (
    <button
      type="button"
      title={props.title}
      aria-pressed={props.active}
      onClick={props.onClick}
      class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold transition-colors"
      classList={{
        "bg-blue-500/15 text-blue-600 ring-1 ring-inset ring-blue-500/50 dark:bg-blue-400/15 dark:text-blue-300 dark:ring-blue-400/50": props.active,
        "text-gray-500 hover:bg-gray-200 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100": !props.active,
      }}
    >
      {props.children}
    </button>
  );
}

function IconButton(props: { title: string; icon: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      class="flex h-6 w-6 items-center justify-center rounded-md text-xs text-gray-500 transition-colors hover:bg-gray-300/70 hover:text-gray-800 disabled:pointer-events-none disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100"
    >
      <i class={`fa-solid ${props.icon}`} />
    </button>
  );
}

export function CodeSearchPanel(props: Props) {
  const stored = readStoredOptions();
  const [query, setQuery] = createSignal("");
  const [caseSensitive, setCaseSensitive] = createSignal(!!stored.caseSensitive);
  const [wholeWord, setWholeWord] = createSignal(!!stored.wholeWord);
  const [regex, setRegex] = createSignal(!!stored.regex);
  const [showDetails, setShowDetails] = createSignal(!!stored.showDetails);
  const [include, setInclude] = createSignal("");
  const [exclude, setExclude] = createSignal("");

  const [matches, setMatches] = createSignal<CodeSearchMatch[]>([]);
  const [truncated, setTruncated] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [searched, setSearched] = createSignal(false);
  const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());
  const [dismissed, setDismissed] = createSignal<Set<string>>(new Set());
  /** Regex da pesquisa cujos resultados estão na tela (para destacar). */
  const [resultRegex, setResultRegex] = createSignal<RegExp | null>(null);

  let inputRef: HTMLInputElement | undefined;
  let timer: number | undefined;
  let request = 0;

  createEffect(() => {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify({
        caseSensitive: caseSensitive(), wholeWord: wholeWord(), regex: regex(), showDetails: showDetails(),
      }));
    } catch { /* armazenamento indisponível */ }
  });

  createEffect(on(() => props.focusNonce, () => {
    requestAnimationFrame(() => {
      inputRef?.focus();
      inputRef?.select();
    });
  }));

  const runSearch = async () => {
    window.clearTimeout(timer);
    const id = ++request;
    const text = query();
    if (!text) {
      void cancelSearch().catch(() => undefined);
      setMatches([]);
      setTruncated(false);
      setError(null);
      setLoading(false);
      setSearched(false);
      return;
    }

    const options = {
      query: text,
      caseSensitive: caseSensitive(),
      wholeWord: wholeWord(),
      regex: regex(),
      include: include(),
      exclude: exclude(),
    };
    setLoading(true);
    setError(null);
    try {
      const result = await searchInFiles(props.repoPath, props.branch, props.isWorktree, options);
      if (id !== request || result.cancelled) return;
      setMatches(result.matches);
      setTruncated(result.truncated);
      setResultRegex(buildSearchRegex(options));
      setCollapsed(new Set<string>());
      setDismissed(new Set<string>());
      setSearched(true);
    } catch (err) {
      if (id !== request) return;
      setMatches([]);
      setTruncated(false);
      setError(String(err));
      setSearched(true);
    } finally {
      if (id === request) setLoading(false);
    }
  };

  // Pesquisa enquanto digita (com um pequeno atraso) e quando muda a branch ou as opções.
  createEffect(on(
    [query, caseSensitive, wholeWord, regex, include, exclude, () => props.branch, () => props.isWorktree, () => props.repoPath],
    () => {
      window.clearTimeout(timer);
      if (!query()) {
        void runSearch();
        return;
      }
      timer = window.setTimeout(() => void runSearch(), SEARCH_DELAY);
    },
    { defer: true },
  ));

  onCleanup(() => window.clearTimeout(timer));

  const groups = createMemo<FileGroup[]>(() => {
    const byPath = new Map<string, CodeSearchMatch[]>();
    const hidden = dismissed();
    for (const match of matches()) {
      if (hidden.has(match.path)) continue;
      const list = byPath.get(match.path);
      if (list) list.push(match);
      else byPath.set(match.path, [match]);
    }
    const highlight = resultRegex();
    return [...byPath.entries()].map(([path, list]) => {
      const slash = path.lastIndexOf("/");
      return {
        path,
        name: path.slice(slash + 1),
        folder: slash > 0 ? path.slice(0, slash) : "",
        matches: list,
        count: list.reduce((total, item) => total + countMatches(item.text, highlight), 0),
      };
    });
  });

  const totalResults = createMemo(() => groups().reduce((total, group) => total + group.count, 0));
  const allCollapsed = () => groups().length > 0 && groups().every((group) => collapsed().has(group.path));

  const toggleGroup = (path: string) => {
    const next = new Set(collapsed());
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setCollapsed(next);
  };

  const toggleAll = () => {
    setCollapsed(allCollapsed() ? new Set<string>() : new Set(groups().map((group) => group.path)));
  };

  const dismissGroup = (path: string) => {
    const next = new Set(dismissed());
    next.add(path);
    setDismissed(next);
  };

  const clearAll = () => {
    setQuery("");
    inputRef?.focus();
  };

  const plural = (count: number, one: string, other: string) =>
    (count === 1 ? one : other).replace("{{count}}", count.toLocaleString());

  const summary = () => props.t("search").summary
    .replace("{{results}}", plural(totalResults(), props.t("search").result_one, props.t("search").result_other))
    .replace("{{files}}", plural(groups().length, props.t("search").file_one, props.t("search").file_other));

  /** Trecho da linha mostrado na lista: sem a indentação e começando perto da ocorrência. */
  const previewOf = (match: CodeSearchMatch) => {
    const highlight = resultRegex();
    let text = match.text;
    let leading = match.cutStart;
    const indent = text.length - text.trimStart().length;
    text = text.trimStart();
    let first = -1;
    if (highlight) {
      highlight.lastIndex = 0;
      const found = highlight.exec(text);
      first = found ? found.index : -1;
    } else {
      first = Math.max(0, match.column - 1 - indent);
    }
    if (first > PREVIEW_LEAD + 8) {
      text = text.slice(first - PREVIEW_LEAD);
      leading = true;
    }
    return { segments: splitMatches(text, highlight), leading, trailing: match.cutEnd };
  };

  const isSelected = (match: CodeSearchMatch) =>
    props.selected?.path === match.path && props.selected?.line === match.line;

  const inputClass = "w-full rounded-md border border-gray-300 bg-gray-100 py-1 text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500";

  return (
    <div class="flex h-full min-h-0 flex-col">
      {/* Campo e opções */}
      <div class="flex flex-col gap-2 border-b border-gray-300 px-3 pb-3 dark:border-gray-700">
        <div class="flex items-start gap-1.5">
          <button
            type="button"
            title={props.t("search").toggle_details}
            onClick={() => setShowDetails((value) => !value)}
            class="mt-1 flex h-6 w-4 shrink-0 items-center justify-center text-[10px] text-gray-400 transition-colors hover:text-gray-700 dark:hover:text-gray-200"
          >
            <i class="fa-solid fa-chevron-right transition-transform duration-200" classList={{ "rotate-90": showDetails() }} />
          </button>

          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <div class="relative">
              <i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
              <input
                ref={inputRef}
                type="text"
                spellcheck={false}
                placeholder={props.t("search").placeholder}
                class={`${inputClass} pl-8 pr-[5.5rem]`}
                classList={{ "!border-red-500 focus:!ring-red-500": !!error() }}
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void runSearch();
                  else if (event.key === "Escape" && query()) {
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
              />
              <div class="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                <OptionToggle active={caseSensitive()} title={props.t("search").match_case} onClick={() => setCaseSensitive((v) => !v)}>
                  Aa
                </OptionToggle>
                <OptionToggle active={wholeWord()} title={props.t("search").whole_word} onClick={() => setWholeWord((v) => !v)}>
                  <span class="underline decoration-[1.5px] underline-offset-2">ab</span>
                </OptionToggle>
                <OptionToggle active={regex()} title={props.t("search").use_regex} onClick={() => setRegex((v) => !v)}>
                  <span class="font-mono">.*</span>
                </OptionToggle>
              </div>
            </div>

            <Show when={showDetails()}>
              <div class="flex flex-col gap-2">
                <label class="flex flex-col gap-1">
                  <span class="text-[11px] font-medium text-gray-500 dark:text-gray-400">{props.t("search").include}</span>
                  <input
                    type="text"
                    spellcheck={false}
                    placeholder={props.t("search").include_placeholder}
                    class={`${inputClass} px-2 text-xs`}
                    value={include()}
                    onInput={(event) => setInclude(event.currentTarget.value)}
                    onKeyDown={(event) => event.key === "Enter" && void runSearch()}
                  />
                </label>
                <label class="flex flex-col gap-1">
                  <span class="text-[11px] font-medium text-gray-500 dark:text-gray-400">{props.t("search").exclude}</span>
                  <input
                    type="text"
                    spellcheck={false}
                    placeholder={props.t("search").exclude_placeholder}
                    class={`${inputClass} px-2 text-xs`}
                    value={exclude()}
                    onInput={(event) => setExclude(event.currentTarget.value)}
                    onKeyDown={(event) => event.key === "Enter" && void runSearch()}
                  />
                </label>
              </div>
            </Show>
          </div>
        </div>

        <div class="flex items-center gap-1.5 pl-5 text-[11px] text-gray-500 dark:text-gray-400">
          <i class={`fa-solid ${props.isWorktree ? "fa-folder-open" : "fa-code-branch"} text-[10px]`} />
          <span class="truncate" title={props.isWorktree ? props.t("search").scope_worktree_hint : props.branch}>
            {props.isWorktree ? props.t("search").scope_worktree : props.branch}
          </span>
        </div>
      </div>

      {/* Barra de progresso */}
      <div class="relative h-0.5 shrink-0 overflow-hidden">
        <Show when={loading()}>
          <div class="code-search-progress absolute inset-y-0 w-1/3 rounded-full bg-blue-500" />
        </Show>
      </div>

      {/* Resumo */}
      <Show when={query() && searched() && !error() && groups().length > 0}>
        <div class="flex items-center gap-1 px-3 py-1.5">
          <span class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">{summary()}</span>
          <IconButton title={props.t("search").refresh} icon="fa-rotate-right" onClick={() => void runSearch()} disabled={loading()} />
          <IconButton
            title={allCollapsed() ? props.t("search").expand_all : props.t("search").collapse_all}
            icon={allCollapsed() ? "fa-angles-down" : "fa-angles-up"}
            onClick={toggleAll}
          />
          <IconButton title={props.t("search").clear} icon="fa-xmark" onClick={clearAll} />
        </div>
      </Show>

      <Show when={truncated() && query() && !error()}>
        <div class="mx-3 mb-1.5 flex items-start gap-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          <i class="fa-solid fa-triangle-exclamation mt-0.5" />
          <span>{props.t("search").truncated.replace("{{count}}", matches().length.toLocaleString())}</span>
        </div>
      </Show>

      {/* Resultados */}
      <div class="min-h-0 flex-1 overflow-auto pb-3" classList={{ "opacity-60 transition-opacity": loading() && searched() }}>
        <Show when={!query()}>
          <div class="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-500 text-white shadow-lg shadow-blue-500/25">
              <i class="fa-solid fa-magnifying-glass-arrow-right text-lg" />
            </div>
            <div class="space-y-1">
              <p class="text-sm font-semibold text-gray-700 dark:text-gray-200">{props.t("search").empty_title}</p>
              <p class="text-xs text-gray-500 dark:text-gray-400">{props.t("search").empty_hint}</p>
            </div>
            <kbd class="rounded-md border border-gray-300 bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-500 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
              Ctrl + Shift + F
            </kbd>
          </div>
        </Show>

        <Show when={query() && error()}>
          <div class="mx-3 mt-2 flex items-start gap-2 rounded-md bg-red-500/10 px-2.5 py-2 text-xs text-red-600 dark:text-red-400">
            <i class="fa-solid fa-circle-exclamation mt-0.5" />
            <div class="min-w-0">
              <p class="font-semibold">{regex() ? props.t("search").invalid_regex : props.t("search").error}</p>
              <p class="break-words opacity-80">{error()}</p>
            </div>
          </div>
        </Show>

        <Show when={query() && searched() && !loading() && !error() && groups().length === 0}>
          <div class="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <i class="fa-regular fa-face-meh text-2xl text-gray-400" />
            <p class="text-sm font-medium text-gray-600 dark:text-gray-300">{props.t("search").no_results}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{props.t("search").no_results_hint}</p>
          </div>
        </Show>

        <Show when={query() && !error()}>
          <For each={groups()}>
            {(group) => (
              <div class="mt-0.5">
                <div
                  role="button"
                  tabIndex={0}
                  class="group/file mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-sm hover:bg-gray-300/60 dark:hover:bg-white/5"
                  onClick={() => toggleGroup(group.path)}
                  onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), toggleGroup(group.path))}
                  title={group.path}
                >
                  <i
                    class="fa-solid fa-chevron-right w-3 shrink-0 text-[9px] text-gray-400 transition-transform duration-150"
                    classList={{ "rotate-90": !collapsed().has(group.path) }}
                  />
                  <FileIcon fileName={group.name} size={16} class="shrink-0" />
                  <span class="shrink-0 font-medium text-gray-800 dark:text-gray-100">{group.name}</span>
                  <span class="min-w-0 flex-1 truncate text-[11px] text-gray-500 dark:text-gray-400">{group.folder}</span>
                  <button
                    type="button"
                    title={props.t("search").dismiss_file}
                    class="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] text-gray-500 hover:bg-gray-400/30 hover:text-gray-800 group-hover/file:flex dark:hover:text-gray-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      dismissGroup(group.path);
                    }}
                  >
                    <i class="fa-solid fa-xmark" />
                  </button>
                  <span class="shrink-0 rounded-full bg-gray-300 px-1.5 text-[10px] font-semibold leading-4 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                    {group.count}
                  </span>
                </div>

                <Show when={!collapsed().has(group.path)}>
                  <div class="relative ml-[1.15rem] border-l border-gray-300 pl-1 dark:border-gray-700/80">
                    <For each={group.matches}>
                      {(match) => {
                        const preview = previewOf(match);
                        return (
                          <button
                            type="button"
                            class="mx-1 flex w-[calc(100%-0.5rem)] items-baseline gap-2 rounded-md px-1.5 py-[3px] text-left font-mono text-xs leading-5 transition-colors"
                            classList={{
                              "bg-blue-500/15 text-gray-900 ring-1 ring-inset ring-blue-500/40 dark:bg-blue-400/15 dark:text-white": isSelected(match),
                              "text-gray-700 hover:bg-gray-300/60 dark:text-gray-300 dark:hover:bg-white/5": !isSelected(match),
                            }}
                            title={`${group.path}:${match.line}`}
                            onClick={() => props.onOpenMatch(match.path, match.line, resultRegex())}
                          >
                            <span class="w-7 shrink-0 select-none text-right text-[10px] tabular-nums text-gray-400 dark:text-gray-500">
                              {match.line}
                            </span>
                            <span class="min-w-0 flex-1 truncate whitespace-pre">
                              <Show when={preview.leading}><span class="text-gray-400">…</span></Show>
                              <For each={preview.segments}>
                                {(segment) => (
                                  <Show when={segment.match} fallback={<span>{segment.text}</span>}>
                                    <mark class="code-search-mark">{segment.text}</mark>
                                  </Show>
                                )}
                              </For>
                              <Show when={preview.trailing}><span class="text-gray-400">…</span></Show>
                            </span>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
