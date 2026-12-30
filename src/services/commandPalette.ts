import { createEffect, createSignal, onCleanup, untrack, type Accessor } from "solid-js";

export type PaletteFilter = "all" | "files" | "branches" | "repos" | "commands";

export type PaletteCommand = {
  id: string;
  label: string;
  icon: string;
  /** Outras palavras que também encontram o comando. */
  keywords?: string;
  shortcut?: string;
  run: () => void;
};

// ── Abrir e fechar ─────────────────────────────────────────────────────────

const [paletteFilter, setPaletteFilter] = createSignal<PaletteFilter | null>(null);

/** Filtro com que a paleta está aberta (`null` = fechada). */
export { paletteFilter };
export const openPalette = (filter: PaletteFilter = "all") => setPaletteFilter(filter);
export const closePalette = () => setPaletteFilter(null);

export const isMac = /mac/i.test(navigator.userAgent);
export const shortcutLabel = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);

// ── Comandos oferecidos por cada tela ──────────────────────────────────────

const [sources, setSources] = createSignal<Accessor<PaletteCommand[]>[]>([]);

/** Oferece comandos enquanto o componente estiver montado. */
export function registerPaletteCommands(commands: Accessor<PaletteCommand[]>) {
  setSources((previous) => [...previous, commands]);
  onCleanup(() => setSources((previous) => previous.filter((source) => source !== commands)));
}

export const paletteCommands = () => sources().flatMap((source) => source());

// ── Pedidos para telas que talvez ainda não estejam abertas ────────────────

export type UiRequest =
  | { type: "checkout"; repoPath: string; branch: string; remote: boolean }
  | { type: "branch-cleanup"; repoPath: string }
  | { type: "repo-config"; repoPath: string }
  | { type: "open-file"; repoPath: string; path: string }
  | { type: "search-code"; repoPath: string }
  /** Sem `query`, só abre a busca no histórico. */
  | { type: "search-history"; repoPath: string; query?: string; caseSensitive?: boolean; regex?: boolean };

/** Pedido que nenhuma tela atendeu nesse tempo é descartado, para não agir fora de hora. */
const REQUEST_LIFETIME = 5000;

const [request, setRequest] = createSignal<{ value: UiRequest; at: number } | null>(null);

export const sendUiRequest = (value: UiRequest) => setRequest({ value, at: Date.now() });

/** Atende um tipo de pedido do repositório, inclusive um feito antes de a tela montar. */
export function onUiRequest<T extends UiRequest["type"]>(
  type: T,
  repoPath: Accessor<string>,
  handler: (value: Extract<UiRequest, { type: T }>) => void,
) {
  createEffect(() => {
    const current = request();
    if (!current || current.value.type !== type || current.value.repoPath !== repoPath()) return;
    setRequest(null);
    if (Date.now() - current.at > REQUEST_LIFETIME) return;
    // Depois dos efeitos de montagem da tela (que carregam a raiz, a branch etc.).
    setTimeout(() => untrack(() => handler(current.value as Extract<UiRequest, { type: T }>)), 0);
  });
}
