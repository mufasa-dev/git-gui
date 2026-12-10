import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { useApp } from "../../context/AppContext";
import { loadBranchOptions } from "../../services/multiDashboardService";

interface Props {
  /** Caminho do repositório. */
  path: string;
  /** Branch escolhida para o dashboard; `undefined` = branch atual (checkout) do projeto. */
  value?: string;
  onChange: (branch: string | undefined) => void;
  /** Nome da branch atual já conhecido (evita mostrar só "Branch atual" antes de abrir). */
  currentHint?: string;
  class?: string;
}

/**
 * Seletor de branch usado no dashboard multi-projeto. Só muda a branch que o
 * dashboard lê (não faz checkout). O popup é renderizado num Portal com posição
 * fixa para não ser cortado por tabelas/diálogos com overflow.
 */
export default function ProjectBranchSelect(props: Props) {
  const { t } = useApp();
  const md = () => t("multi_dashboard");

  const [open, setOpen] = createSignal(false);
  const [search, setSearch] = createSignal("");
  const [position, setPosition] = createSignal({ top: 0, left: 0, width: 260, maxHeight: 320 });

  // Só busca as branches quando o popup abre pela primeira vez.
  const [requested, setRequested] = createSignal(false);
  const [options] = createResource(
    () => (requested() ? props.path : null),
    path => loadBranchOptions(path),
  );

  let buttonRef: HTMLButtonElement | undefined;
  let popupRef: HTMLDivElement | undefined;

  const close = () => {
    setOpen(false);
    setSearch("");
  };

  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    if (open()) return close();
    setRequested(true);

    const rect = buttonRef!.getBoundingClientRect();
    const width = Math.max(rect.width, 260);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(360, openUp ? spaceAbove : spaceBelow);
    setPosition({
      top: openUp ? rect.top - maxHeight - 4 : rect.bottom + 4,
      left: Math.min(rect.left, window.innerWidth - width - 8),
      width,
      maxHeight,
    });
    setOpen(true);
  };

  const onDocumentMouseDown = (event: MouseEvent) => {
    const target = event.target as Node;
    if (popupRef?.contains(target) || buttonRef?.contains(target)) return;
    close();
  };
  const onScroll = (event: Event) => {
    if (popupRef?.contains(event.target as Node)) return;
    close();
  };
  document.addEventListener("mousedown", onDocumentMouseDown);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", close);
  onCleanup(() => {
    document.removeEventListener("mousedown", onDocumentMouseDown);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", close);
  });

  const filter = (list: string[]) => {
    const term = search().trim().toLowerCase();
    return term ? list.filter(branch => branch.toLowerCase().includes(term)) : list;
  };
  const localBranches = createMemo(() => filter(options()?.local ?? []));
  const remoteBranches = createMemo(() => filter(options()?.remote ?? []));

  const pick = (branch: string | undefined) => {
    // Escolher a branch atual explicitamente equivale a "seguir a branch atual".
    props.onChange(branch && branch !== options()?.current ? branch : undefined);
    close();
  };

  const Item = (itemProps: { branch: string; remote?: boolean }) => (
    <button
      class={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-[11px] transition-colors ${
        props.value === itemProps.branch
          ? "bg-blue-600 font-bold text-white"
          : "text-gray-700 hover:bg-blue-100 dark:text-gray-200 dark:hover:bg-blue-900/60"
      }`}
      title={itemProps.branch}
      onClick={() => pick(itemProps.branch)}
    >
      <i class={`fa-solid ${itemProps.remote ? "fa-cloud" : "fa-code-branch"} text-[10px] opacity-60`}></i>
      <span class="truncate">{itemProps.branch}</span>
      <Show when={itemProps.branch === options()?.current}>
        <span class="ml-auto shrink-0 rounded bg-green-500/20 px-1.5 font-sans text-[9px] font-bold uppercase text-green-600 dark:text-green-400">
          {md().checked_out}
        </span>
      </Show>
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        class={`flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
          props.value
            ? "border-blue-400/60 bg-blue-500/10 text-blue-700 dark:text-blue-200"
            : "border-gray-300 bg-white text-gray-800 hover:border-gray-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:hover:border-gray-500"
        } ${props.class || ""}`}
        title={props.value ? md().custom_branch_hint : md().current_branch_hint}
        onClick={toggle}
      >
        <i class={`fa-solid ${props.value ? "fa-eye" : "fa-code-branch"} text-[10px] opacity-70`}></i>
        <span class="truncate">{props.value ?? (options()?.current || props.currentHint || md().current_branch)}</span>
        <i class={`fa-solid fa-caret-down ml-auto text-[10px] opacity-50`}></i>
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={popupRef}
            class="fixed z-[9999] flex flex-col overflow-hidden rounded-lg border border-gray-300 bg-white text-sm shadow-2xl dark:border-gray-700 dark:bg-gray-800"
            style={{
              top: `${position().top}px`,
              left: `${position().left}px`,
              width: `${position().width}px`,
              "max-height": `${position().maxHeight}px`,
            }}
          >
            <input
              type="text"
              class="w-full border-b border-gray-300 bg-white px-3 py-2 text-xs outline-none focus:bg-blue-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:focus:bg-gray-700"
              placeholder={md().search_branch}
              value={search()}
              onInput={e => setSearch(e.currentTarget.value)}
              onKeyDown={e => { if (e.key === "Escape") close(); }}
              autofocus
            />
            <div class="flex-1 overflow-y-auto p-1">
              <Show when={!options.loading} fallback={
                <div class="flex items-center justify-center p-4"><i class="fa-solid fa-spinner animate-spin text-blue-400"></i></div>
              }>
                <Show when={!options.error} fallback={
                  <div class="p-3 text-center text-xs text-red-500">{md().load_error}</div>
                }>
                  {/* Seguir a branch atual (padrão) */}
                  <button
                    class={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] transition-colors ${
                      !props.value ? "bg-blue-600 font-bold text-white" : "text-gray-700 hover:bg-blue-100 dark:text-gray-200 dark:hover:bg-blue-900/60"
                    }`}
                    onClick={() => pick(undefined)}
                  >
                    <i class="fa-solid fa-location-crosshairs text-[10px] opacity-70"></i>
                    <span class="truncate">{md().current_branch} ({options()?.current || "—"})</span>
                  </button>

                  <Show when={localBranches().length > 0}>
                    <div class="mb-1 mt-2 px-2 text-[10px] font-bold uppercase tracking-wider text-gray-500">{md().local_branches}</div>
                    <For each={localBranches()}>{branch => <Item branch={branch} />}</For>
                  </Show>
                  <Show when={remoteBranches().length > 0}>
                    <div class="mb-1 mt-2 px-2 text-[10px] font-bold uppercase tracking-wider text-gray-500">{md().remote_branches}</div>
                    <For each={remoteBranches()}>{branch => <Item branch={branch} remote />}</For>
                  </Show>
                  <Show when={!localBranches().length && !remoteBranches().length}>
                    <div class="p-3 text-center text-xs italic text-gray-500">{t("common").no_results}</div>
                  </Show>
                </Show>
              </Show>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  );
}
