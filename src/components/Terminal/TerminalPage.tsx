import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { useApp } from "../../context/AppContext";
import { notify } from "../../utils/notifications";
import { ShellInfo } from "../../services/terminalService";
import ShellIcon from "./ShellIcon";
import {
  activeTerminalId,
  attachTerminal,
  clearTerminal,
  closeTerminal,
  createTerminal,
  detachTerminal,
  fitTerminal,
  focusTerminal,
  loadShells,
  setActiveTerminal,
  terminalsForRepo,
  terminalTitle,
} from "./terminalStore";

/** Área onde o xterm do terminal selecionado é "pendurado". */
function TerminalView(props: { id: string }) {
  let container!: HTMLDivElement;

  onMount(() => {
    const id = props.id;
    attachTerminal(id, container);
    focusTerminal(id);

    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitTerminal(id));
    });
    observer.observe(container);

    onCleanup(() => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      detachTerminal(id);
    });
  });

  return <div ref={container} class="min-h-0 min-w-0 flex-1 overflow-hidden pl-2 pt-2" onClick={() => focusTerminal(props.id)} />;
}

export default function TerminalPage(props: { repoPath: string }) {
  const { t } = useApp();
  const [shells, setShells] = createSignal<ShellInfo[]>([]);
  const [menuOpen, setMenuOpen] = createSignal(false);
  let menuRef: HTMLDivElement | undefined;

  const terminals = () => terminalsForRepo(props.repoPath);
  const activeId = () => activeTerminalId(props.repoPath);
  const activeSession = () => terminals().find(s => s.id === activeId()) ?? null;

  const handleClickOutside = (event: MouseEvent) => {
    if (menuOpen() && menuRef && !menuRef.contains(event.target as Node)) setMenuOpen(false);
  };

  onMount(() => {
    loadShells().then(setShells).catch(() => setShells([]));
    document.addEventListener("click", handleClickOutside);
  });
  onCleanup(() => document.removeEventListener("click", handleClickOutside));

  const addTerminal = async (shell: ShellInfo) => {
    setMenuOpen(false);
    try {
      await createTerminal(props.repoPath, shell);
    } catch (error) {
      notify.error(t("terminal").error_opening, String(error));
    }
  };

  const onAddClick = () => {
    const list = shells();
    if (list.length === 1) void addTerminal(list[0]);
    else if (list.length > 1) setMenuOpen(!menuOpen());
    else notify.error(t("terminal").error_opening, t("terminal").no_shells);
  };

  return (
    <div class="flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden p-2">
      {/* Terminal selecionado */}
      <section class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-300 bg-[#0d1117] dark:border-gray-700">
        <div class="flex h-9 shrink-0 items-center gap-2 border-b border-gray-700/70 bg-gray-800 px-3 text-sm text-gray-200">
          <Show when={activeSession()}>
            {session => (
              <>
                <ShellIcon icon={session().icon} />
                <span class="truncate font-medium">{terminalTitle(session())}</span>
                <span class="truncate text-xs text-gray-500" title={session().repoPath}>{session().repoPath}</span>
                <Show when={session().exited}>
                  <span class="shrink-0 rounded bg-gray-700 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-gray-300">
                    {t("terminal").exited}
                  </span>
                </Show>
                <div class="ml-auto flex shrink-0 items-center gap-1">
                  <button
                    class="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-700 hover:text-white"
                    title={t("terminal").clear}
                    onClick={() => { clearTerminal(session().id); focusTerminal(session().id); }}
                  >
                    <i class="fa-solid fa-eraser text-xs" />
                  </button>
                  <button
                    class="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-red-500/20 hover:text-red-400"
                    title={t("terminal").close_terminal}
                    onClick={() => void closeTerminal(session().id)}
                  >
                    <i class="fa-solid fa-trash-can text-xs" />
                  </button>
                </div>
              </>
            )}
          </Show>
        </div>
        <Show when={activeId()} keyed>
          {id => <TerminalView id={id} />}
        </Show>
      </section>

      {/* Lista de terminais do projeto */}
      <aside class="flex w-60 shrink-0 flex-col overflow-hidden rounded-lg border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div class="flex h-9 shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-gray-700">
          <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            {t("terminal").terminals}
          </span>
          <div ref={menuRef} class="relative">
            <button
              class="flex h-7 items-center gap-1 rounded px-2 text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700"
              title={t("terminal").new_terminal}
              onClick={onAddClick}
            >
              <i class="fa-solid fa-plus text-xs" />
              <Show when={shells().length > 1}>
                <i class="fa-solid fa-caret-down text-[10px]" />
              </Show>
            </button>
            <Show when={menuOpen()}>
              <div class="absolute right-0 top-full z-50 mt-1 w-56 rounded-md border bg-white py-1 shadow-lg dark:border-gray-600 dark:bg-gray-700">
                <For each={shells()}>
                  {shell => (
                    <button
                      class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100 dark:text-white dark:hover:bg-gray-600"
                      onClick={() => void addTerminal(shell)}
                    >
                      <span class="flex w-5 justify-center"><ShellIcon icon={shell.icon} /></span>
                      {shell.name}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <ul class="min-h-0 flex-1 overflow-y-auto py-1">
          <For each={terminals()}>
            {session => (
              <li>
                <div
                  class={`group mx-1 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors ${
                    session.id === activeId()
                      ? "bg-blue-500/15 text-gray-900 dark:bg-blue-500/20 dark:text-white"
                      : "text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60"
                  } ${session.exited ? "opacity-60" : ""}`}
                  onClick={() => setActiveTerminal(props.repoPath, session.id)}
                >
                  <span class="flex w-5 shrink-0 justify-center"><ShellIcon icon={session.icon} /></span>
                  <span class="min-w-0 flex-1 truncate">{terminalTitle(session)}</span>
                  <Show when={session.exited}>
                    <i class="fa-solid fa-circle-stop text-[10px] text-gray-400" title={t("terminal").exited} />
                  </Show>
                  <button
                    class="flex h-6 w-6 shrink-0 items-center justify-center rounded text-gray-400 opacity-0 hover:bg-red-500/20 hover:text-red-400 group-hover:opacity-100"
                    title={t("terminal").close_terminal}
                    onClick={event => {
                      event.stopPropagation();
                      void closeTerminal(session.id);
                    }}
                  >
                    <i class="fa-solid fa-xmark text-xs" />
                  </button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </aside>
    </div>
  );
}
