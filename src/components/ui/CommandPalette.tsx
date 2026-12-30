import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import type { Repo } from "../../models/Repo.model";
import { useApp } from "../../context/AppContext";
import { listBranchFiles, listWorktreeFiles } from "../../services/gitService";
import {
  closePalette, openPalette, paletteCommands, paletteFilter, sendUiRequest, shortcutLabel,
  type PaletteFilter,
} from "../../services/commandPalette";
import { foldText, fuzzyMatch } from "../../utils/fuzzy";

type Props = {
  repos: Repo[];
  activeRepo: Repo | null;
  /** Branch exibida na tela de arquivos: é dela que vem a lista de arquivos. */
  branch: string;
  onOpenRepo: (path: string) => void;
  goToPage: (page: string) => void;
};

type Kind = Exclude<PaletteFilter, "all">;
type Item = {
  id: string;
  kind: Kind;
  icon: string;
  label: string;
  /** Texto secundário (pasta do arquivo, caminho do repositório...). */
  detail?: string;
  shortcut?: string;
  /** Texto pesquisado e onde o `label` começa dentro dele. */
  text: string;
  folded: string;
  nameStart: number;
  run: () => void;
};
type Result = { item: Item; positions: number[] };
type Group = { title: string; results: Result[] };

const FILTERS: PaletteFilter[] = ["all", "files", "branches", "repos", "commands"];
const RECENTS_KEY = "palette.recents";
const MAX_RECENTS = 30;
/** Quantos itens cada grupo mostra em "Tudo" e num filtro só. */
const GROUP_LIMIT = 6;
const FILTER_LIMIT = 60;

function readRecents(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export default function CommandPalette(props: Props) {
  const { t } = useApp();
  const tr = () => t("palette");
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const [recents, setRecents] = createSignal(readRecents());
  const [files, setFiles] = createSignal<{ key: string; items: Item[] }>({ key: "", items: [] });
  const [filesLoading, setFilesLoading] = createSignal(false);
  let input: HTMLInputElement | undefined;
  let list: HTMLDivElement | undefined;
  let previousFocus: HTMLElement | null = null;
  let filesRequest = 0;

  const isOpen = createMemo(() => paletteFilter() !== null);
  const filter = () => paletteFilter() ?? "all";

  const makeItem = (item: Omit<Item, "text" | "folded" | "nameStart">, text = item.label, nameStart = 0): Item =>
    ({ ...item, text, folded: foldText(text), nameStart });

  // ── Itens ──────────────────────────────────────────────────────────────

  const commandItems = createMemo<Item[]>(() => !isOpen() ? [] : paletteCommands().map((command) =>
    makeItem(
      { id: `command:${command.id}`, kind: "commands", icon: command.icon, label: command.label, shortcut: command.shortcut, run: command.run },
      command.keywords ? `${command.label} ${command.keywords}` : command.label,
    )));

  const branchItems = createMemo<Item[]>(() => {
    const repo = isOpen() ? props.activeRepo : null;
    if (!repo) return [];
    const checkout = (branch: string, remote: boolean) => {
      props.goToPage("commits");
      sendUiRequest({ type: "checkout", repoPath: repo.path, branch, remote });
    };
    const local = repo.branches.filter((branch) => branch.name !== repo.activeBranch);
    const names = new Set(repo.branches.map((branch) => branch.name));
    // Remota que já tem uma local com o mesmo nome apareceria repetida.
    const remote = (repo.remoteBranches ?? []).filter((name) => !names.has(name.replace(/^[^/]+\//, "")) && !name.endsWith("/HEAD"));
    return [
      ...local.map((branch) => makeItem({
        id: `branch:${repo.path}:${branch.name}`, kind: "branches", icon: "fa-solid fa-code-branch",
        label: branch.name, detail: tr().switch_branch, run: () => checkout(branch.name, false),
      })),
      ...remote.map((name) => makeItem({
        id: `remote:${repo.path}:${name}`, kind: "branches", icon: "fa-solid fa-cloud-arrow-down",
        label: name, detail: tr().checkout_remote, run: () => checkout(name, true),
      })),
    ];
  });

  const repoItems = createMemo<Item[]>(() => !isOpen() ? [] : props.repos
    .filter((repo) => repo.path !== props.activeRepo?.path)
    .map((repo) => makeItem({
      id: `repo:${repo.path}`, kind: "repos", icon: "fa-solid fa-folder-open",
      label: repo.name, detail: repo.path, run: () => props.onOpenRepo(repo.path),
    }, `${repo.name} ${repo.path}`)));

  /** Só carrega quando os arquivos vão aparecer; depois a lista fica guardada até recarregar. */
  const filesKey = createMemo(() => {
    const repo = props.activeRepo;
    const wanted = filter() === "files" || (filter() === "all" && !!query().trim());
    return isOpen() && repo && wanted ? `${repo.path}\u0000${props.branch}` : "";
  });
  createEffect(on(filesKey, async (key) => {
    if (!key || !props.activeRepo) return;
    const id = ++filesRequest;
    const { path: repoPath, activeBranch } = props.activeRepo;
    const branch = props.branch || activeBranch || "";
    if (files().key !== key) setFiles({ key, items: [] });
    setFilesLoading(true);
    try {
      const paths = branch === activeBranch ? await listWorktreeFiles(repoPath) : await listBranchFiles(repoPath, branch);
      if (id !== filesRequest) return;
      setFiles({
        key,
        items: paths.map((path) => {
          const nameStart = path.lastIndexOf("/") + 1;
          return makeItem({
            id: `file:${repoPath}:${path}`, kind: "files", icon: "fa-regular fa-file-lines",
            label: path.slice(nameStart), detail: path.slice(0, Math.max(0, nameStart - 1)),
            run: () => {
              props.goToPage("files");
              sendUiRequest({ type: "open-file", repoPath, path });
            },
          }, path, nameStart);
        }),
      });
    } catch (error) {
      console.error("Erro ao listar arquivos para a paleta:", error);
    } finally {
      if (id === filesRequest) setFilesLoading(false);
    }
  }));
  const fileItems = () => (filesKey() && files().key === filesKey() ? files().items : []);

  const title = (kind: PaletteFilter) => ({
    all: tr().all,
    files: t("file").files,
    branches: tr().branches,
    repos: t("repository").repositories,
    commands: tr().commands,
  })[kind];

  // ── Resultados ─────────────────────────────────────────────────────────

  const search = (items: Item[], limit: number): (Result & { score: number })[] => {
    const text = query().trim();
    const found: (Result & { score: number })[] = [];
    for (const item of items) {
      const match = fuzzyMatch(text, item.folded, item.text, item.nameStart);
      if (match) found.push({ item, positions: match.positions, score: match.score + (recents().includes(item.id) ? 15 : 0) });
    }
    return found.sort((a, b) => b.score - a.score || a.item.text.length - b.item.text.length).slice(0, limit);
  };

  const groups = createMemo<Group[]>(() => {
    if (!isOpen()) return [];
    const sources: Record<Kind, Item[]> = {
      files: fileItems(), branches: branchItems(), repos: repoItems(), commands: commandItems(),
    };
    const kinds: Kind[] = filter() === "all" ? ["commands", "files", "repos", "branches"] : [filter() as Kind];
    const plain = (items: Item[]): Result[] => items.map((item) => ({ item, positions: [] }));

    if (!query().trim()) {
      const available = new Map(kinds.flatMap((kind) => sources[kind]).map((item) => [item.id, item]));
      const recent = recents().map((id) => available.get(id)).filter((item): item is Item => !!item).slice(0, 5);
      const used = new Set(recent.map((item) => item.id));
      return [
        { title: tr().recent, results: plain(recent) },
        ...kinds.map((kind) => ({
          title: title(kind),
          results: plain(sources[kind].filter((item) => !used.has(item.id)).slice(0, filter() === "all" && kind !== "commands" ? GROUP_LIMIT : FILTER_LIMIT)),
        })),
      ].filter((group) => group.results.length > 0);
    }

    return kinds
      .map((kind) => ({ title: title(kind), results: search(sources[kind], filter() === "all" ? GROUP_LIMIT : FILTER_LIMIT) }))
      .filter((group) => group.results.length > 0)
      // O grupo com o melhor resultado vem primeiro, para o Enter acertar.
      .sort((a, b) => b.results[0].score - a.results[0].score);
  });

  const flat = createMemo(() => groups().flatMap((group) => group.results));
  createEffect(on([query, paletteFilter], () => setSelected(0)));
  const current = () => Math.min(selected(), flat().length - 1);

  const select = (index: number) => {
    const count = flat().length;
    if (!count) return;
    setSelected((index + count) % count);
    list?.querySelector(`[data-index="${current()}"]`)?.scrollIntoView({ block: "nearest" });
  };

  // ── Abrir, fechar e executar ───────────────────────────────────────────

  createEffect(on(isOpen, (open) => {
    if (!open) return;
    setQuery("");
    previousFocus = document.activeElement as HTMLElement | null;
    queueMicrotask(() => input?.focus());
  }));

  const dismiss = () => {
    closePalette();
    previousFocus?.focus?.({ preventScroll: true });
  };

  const run = (item: Item | undefined) => {
    if (!item) return;
    const next = [item.id, ...recents().filter((id) => id !== item.id)].slice(0, MAX_RECENTS);
    setRecents(next);
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
    } catch {
      /* recentes são só conveniência */
    }
    closePalette();
    item.run();
  };

  const onInputKeyDown = (event: KeyboardEvent) => {
    // Durante a composição (japonês, acentos) o Enter confirma o texto, não o item.
    if (event.isComposing) return;
    const page = 8;
    if (event.key === "ArrowDown") select(current() + 1);
    else if (event.key === "ArrowUp") select(current() - 1);
    else if (event.key === "PageDown") select(Math.min(current() + page, flat().length - 1));
    else if (event.key === "PageUp") select(Math.max(current() - page, 0));
    else if (event.key === "Enter") run(flat()[current()]?.item);
    else if (event.key === "Escape") dismiss();
    else if (event.key === "Tab") {
      const step = event.shiftKey ? FILTERS.length - 1 : 1;
      openPalette(FILTERS[(FILTERS.indexOf(filter()) + step) % FILTERS.length]);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const wanted: PaletteFilter | null =
        key === "k" && !event.shiftKey ? "all"
          : key === "p" ? (event.shiftKey ? "commands" : "files")
            : null;
      if (!wanted) return;
      // No terminal, Ctrl+K e Ctrl+P são do shell; Ctrl+Shift+P abre a paleta de lá também.
      if (!event.shiftKey && (event.target as HTMLElement | null)?.closest?.(".xterm")) return;
      event.preventDefault();
      event.stopPropagation();
      if (paletteFilter() === wanted) dismiss();
      // Com outra janela aberta (rebase, conflitos, carregando...) ela tem a vez.
      else if (isOpen() || !document.querySelector(".fixed.inset-0")) openPalette(wanted);
    };
    // Na captura: chega antes do editor e do terminal.
    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  /** Destaca as letras encontradas; `offset` é onde este trecho começa no texto pesquisado. */
  const highlight = (text: string, positions: number[], offset: number) => {
    const marked = new Set(positions);
    const parts: { text: string; match: boolean }[] = [];
    for (let index = 0; index < text.length; index++) {
      const match = marked.has(index + offset);
      const last = parts[parts.length - 1];
      if (last && last.match === match) last.text += text[index];
      else parts.push({ text: text[index], match });
    }
    return <For each={parts}>{(part) => part.match ? <b class="text-blue-600 dark:text-blue-300">{part.text}</b> : <>{part.text}</>}</For>;
  };

  const groupStart = (groupIndex: number) =>
    groups().slice(0, groupIndex).reduce((total, group) => total + group.results.length, 0);

  return (
    <Show when={isOpen()}>
      <Portal>
        <div class="fixed inset-0 z-[80] flex items-start justify-center bg-black/40 px-4 pt-[12vh] dark:bg-black/60" onMouseDown={(event) => event.target === event.currentTarget && dismiss()}>
          <div role="dialog" aria-modal="true" aria-label={tr().title}
            class="flex max-h-[70vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-800 shadow-2xl dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
            <div class="flex items-center gap-3 border-b border-gray-200 px-4 dark:border-gray-700">
              <i class="fa-solid fa-magnifying-glass text-gray-400" aria-hidden="true"></i>
              <input
                ref={input}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-list"
                aria-activedescendant={flat().length ? `palette-item-${current()}` : undefined}
                autocomplete="off"
                spellcheck={false}
                class="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-gray-400"
                placeholder={tr().placeholder}
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={onInputKeyDown}
              />
              <Show when={filesLoading()}>
                <i class="fa-solid fa-circle-notch animate-spin text-sm text-gray-400" title={t("common").loading}></i>
              </Show>
            </div>

            <div class="flex flex-wrap gap-1 border-b border-gray-200 px-3 py-2 dark:border-gray-700">
              <For each={FILTERS}>
                {(value) => (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={filter() === value}
                    class="rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
                    classList={{
                      "bg-blue-600 text-white": filter() === value,
                      "text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700": filter() !== value,
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => openPalette(value)}
                  >
                    {title(value)}
                  </button>
                )}
              </For>
            </div>

            <div ref={list} id="palette-list" role="listbox" aria-label={tr().title} class="min-h-0 flex-1 overflow-y-auto p-2">
              <For
                each={groups()}
                fallback={
                  <p class="px-3 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                    {filesLoading() ? t("common").loading : t("common").no_results}
                  </p>
                }
              >
                {(group, groupIndex) => (
                  <div role="group" aria-label={group.title}>
                    <div class="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">{group.title}</div>
                    <For each={group.results}>
                      {({ item, positions }, index) => {
                        const position = () => groupStart(groupIndex()) + index();
                        return (
                          <div
                            id={`palette-item-${position()}`}
                            data-index={position()}
                            role="option"
                            aria-selected={current() === position()}
                            class="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm"
                            classList={{ "bg-blue-100 dark:bg-blue-900/50": current() === position() }}
                            // mousemove, não mouseenter: a lista rolando sob o mouse parado não muda a seleção.
                            onMouseMove={() => current() !== position() && setSelected(position())}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => run(item)}
                          >
                            <i class={`${item.icon} w-4 shrink-0 text-center text-gray-400`} aria-hidden="true"></i>
                            <span class="max-w-[70%] shrink-0 truncate">{highlight(item.label, positions, item.nameStart)}</span>
                            <span class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400" title={item.detail}>
                              {item.kind === "files" ? highlight(item.detail ?? "", positions, 0) : item.detail}
                            </span>
                            <Show when={item.shortcut}>
                              <kbd class="shrink-0 rounded border border-gray-300 px-1.5 py-0.5 font-sans text-[10px] text-gray-500 dark:border-gray-600 dark:text-gray-400">{item.shortcut}</kbd>
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                )}
              </For>
            </div>

            <div class="flex flex-wrap gap-x-4 gap-y-1 border-t border-gray-200 bg-gray-50 px-4 py-2 text-[11px] text-gray-500 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-400">
              <span>↑↓ {tr().hint_move}</span>
              <span>Enter {tr().hint_run}</span>
              <span>Tab {tr().hint_filter}</span>
              <span class="ml-auto">{shortcutLabel("P")} {t("file").files}</span>
              <span>{shortcutLabel("Shift+P")} {tr().commands}</span>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
