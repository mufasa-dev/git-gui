import { createSignal } from "solid-js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { listen } from "@tauri-apps/api/event";
import {
  ShellInfo,
  killTerminal,
  listTerminalShells,
  resizeTerminal,
  spawnTerminal,
  writeTerminal,
} from "../../services/terminalService";

/**
 * Store global dos terminais integrados.
 *
 * As instâncias do xterm vivem aqui (fora dos componentes), cada uma dentro de
 * um <div> próprio. A tela de terminais apenas "pendura" esse <div> no seu
 * container ao montar e o retira ao desmontar — assim o conteúdo e o processo
 * continuam vivos ao trocar de página ou de projeto.
 */

export type TerminalSession = {
  id: string;
  repoPath: string;
  shellId: string;
  shellName: string;
  icon: string;
  /** Número sequencial dentro do projeto (PowerShell 1, Git Bash 2...). */
  index: number;
  exited: boolean;
  exitCode?: number | null;
};

type Runtime = {
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  opened: boolean;
};

const runtimes = new Map<string, Runtime>();
const [sessions, setSessions] = createSignal<TerminalSession[]>([]);
const [activeByRepo, setActiveByRepo] = createSignal<Record<string, string>>({});
let shellsPromise: Promise<ShellInfo[]> | null = null;
let listenersPromise: Promise<void> | null = null;

const THEME = {
  background: "#0d1117",
  foreground: "#c9d1d9",
  cursor: "#58a6ff",
  cursorAccent: "#0d1117",
  selectionBackground: "#264f78",
  black: "#484f58",
  red: "#ff7b72",
  green: "#3fb950",
  yellow: "#d29922",
  blue: "#58a6ff",
  magenta: "#bc8cff",
  cyan: "#39c5cf",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa198",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#79c0ff",
  brightMagenta: "#d2a8ff",
  brightCyan: "#56d4dd",
  brightWhite: "#f0f6fc",
};

function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function ensureListeners(): Promise<void> {
  if (!listenersPromise) {
    listenersPromise = (async () => {
      await listen<{ id: string; data: string }>("terminal-output", event => {
        runtimes.get(event.payload.id)?.term.write(base64ToBytes(event.payload.data));
      });
      await listen<{ id: string; code: number | null }>("terminal-exit", event => {
        const { id, code } = event.payload;
        const runtime = runtimes.get(id);
        if (!runtime) return;
        runtime.term.write(`\r\n\x1b[90m[exit${code != null ? ` ${code}` : ""}]\x1b[0m\r\n`);
        setSessions(prev => prev.map(s => (s.id === id ? { ...s, exited: true, exitCode: code } : s)));
      });
    })().catch(error => {
      listenersPromise = null;
      throw error;
    });
  }
  return listenersPromise;
}

// ---------------------------------------------------------------- consultas

export const allTerminals = sessions;

export function terminalsForRepo(repoPath: string | null | undefined): TerminalSession[] {
  if (!repoPath) return [];
  return sessions().filter(s => s.repoPath === repoPath);
}

export function activeTerminalId(repoPath: string | null | undefined): string | null {
  const list = terminalsForRepo(repoPath);
  if (!list.length) return null;
  const selected = activeByRepo()[repoPath!];
  return list.some(s => s.id === selected) ? selected : list[list.length - 1].id;
}

export function setActiveTerminal(repoPath: string, id: string) {
  setActiveByRepo(prev => ({ ...prev, [repoPath]: id }));
}

export function terminalTitle(session: TerminalSession): string {
  return `${session.shellName} ${session.index}`;
}

export function loadShells(force = false): Promise<ShellInfo[]> {
  if (!shellsPromise || force) {
    shellsPromise = listTerminalShells().catch(error => {
      shellsPromise = null;
      throw error;
    });
  }
  return shellsPromise;
}

// ---------------------------------------------------------------- ações

export async function createTerminal(repoPath: string, shell: ShellInfo): Promise<string> {
  await ensureListeners();

  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const term = new Terminal({
    fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, "JetBrains Mono", Menlo, "Courier New", monospace',
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    scrollback: 10000,
    theme: THEME,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);

  // Ctrl+C copia quando há seleção (senão envia ^C); Ctrl+V deixa o navegador colar.
  term.attachCustomKeyEventHandler(event => {
    if (event.type !== "keydown") return true;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === "c" && term.hasSelection()) {
      void navigator.clipboard?.writeText(term.getSelection());
      term.clearSelection();
      return false;
    }
    if (mod && key === "v") return false;
    return true;
  });

  const host = document.createElement("div");
  host.style.width = "100%";
  host.style.height = "100%";

  term.onData(data => void writeTerminal(id, data).catch(() => {}));
  term.onResize(({ cols, rows }) => void resizeTerminal(id, cols, rows).catch(() => {}));

  runtimes.set(id, { term, fit, host, opened: false });

  const index = terminalsForRepo(repoPath)
    .filter(s => s.shellId === shell.id)
    .reduce((max, s) => Math.max(max, s.index), 0) + 1;

  setSessions(prev => [
    ...prev,
    { id, repoPath, shellId: shell.id, shellName: shell.name, icon: shell.icon, index, exited: false },
  ]);
  setActiveTerminal(repoPath, id);

  try {
    await spawnTerminal(id, shell.id, repoPath, term.cols, term.rows);
    // A tela pode ter sido montada (e redimensionado o xterm) enquanto o processo subia.
    await resizeTerminal(id, term.cols, term.rows).catch(() => {});
  } catch (error) {
    disposeRuntime(id);
    setSessions(prev => prev.filter(s => s.id !== id));
    throw error;
  }

  return id;
}

function disposeRuntime(id: string) {
  const runtime = runtimes.get(id);
  if (!runtime) return;
  runtime.host.remove();
  runtime.term.dispose();
  runtimes.delete(id);
}

export async function closeTerminal(id: string) {
  const session = sessions().find(s => s.id === id);
  if (!session) return;

  // Mantém selecionado o vizinho do terminal fechado (como no VS Code).
  const list = terminalsForRepo(session.repoPath);
  const position = list.findIndex(s => s.id === id);
  const neighbor = list[position + 1] ?? list[position - 1];
  if (neighbor && activeTerminalId(session.repoPath) === id) {
    setActiveTerminal(session.repoPath, neighbor.id);
  }

  setSessions(prev => prev.filter(s => s.id !== id));
  disposeRuntime(id);
  await killTerminal(id).catch(() => {});
}

export async function closeTerminalsForRepo(repoPath: string) {
  const ids = terminalsForRepo(repoPath).map(s => s.id);
  await Promise.all(ids.map(closeTerminal));
  setActiveByRepo(prev => {
    if (!(repoPath in prev)) return prev;
    const next = { ...prev };
    delete next[repoPath];
    return next;
  });
}

// ---------------------------------------------------------------- DOM

export function attachTerminal(id: string, container: HTMLElement) {
  const runtime = runtimes.get(id);
  if (!runtime) return;
  if (runtime.host.parentElement !== container) container.appendChild(runtime.host);
  if (!runtime.opened) {
    runtime.term.open(runtime.host);
    runtime.opened = true;
  }
  fitTerminal(id);
  runtime.term.refresh(0, runtime.term.rows - 1);
}

export function detachTerminal(id: string) {
  runtimes.get(id)?.host.remove();
}

export function fitTerminal(id: string) {
  const runtime = runtimes.get(id);
  if (!runtime || !runtime.opened) return;
  const { clientWidth, clientHeight } = runtime.host;
  if (clientWidth <= 0 || clientHeight <= 0) return;
  try {
    runtime.fit.fit();
  } catch {
    // container ainda sem layout definido
  }
}

export function focusTerminal(id: string) {
  runtimes.get(id)?.term.focus();
}

export function clearTerminal(id: string) {
  runtimes.get(id)?.term.clear();
}
