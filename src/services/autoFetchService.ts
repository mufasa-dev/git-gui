import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import { fetchRepo } from "./gitService";
import { remoteAuth } from "./remoteAuth";
import { loadAutoFetchMinutes, saveAutoFetchMinutes } from "./storeService";

/** Opções do intervalo, em minutos (0 = desligado). */
export const AUTO_FETCH_OPTIONS = [0, 5, 10, 30, 60];
const DEFAULT_MINUTES = 5;
const TICK = 30_000;
/** Depois de falhas seguidas (sem rede, token vencido) espera até 8x o intervalo. */
const MAX_BACKOFF = 3;

type FetchStatus = { at: number; failures: number; error?: string };

const [minutes, setMinutes] = createSignal(DEFAULT_MINUTES);
const [statuses, setStatuses] = createSignal<Record<string, FetchStatus>>({});

export const autoFetchMinutes = minutes;

/** Último fetch do repositório nesta sessão (automático ou manual). */
export const autoFetchStatus = (repoPath: string): FetchStatus | undefined => statuses()[repoPath];

export async function setAutoFetchMinutes(value: number) {
  setMinutes(value);
  await saveAutoFetchMinutes(value);
}

export function markFetched(repoPath: string, error?: unknown) {
  setStatuses(previous => ({
    ...previous,
    [repoPath]: error === undefined
      ? { at: Date.now(), failures: 0 }
      : { at: Date.now(), failures: (previous[repoPath]?.failures ?? 0) + 1, error: String(error).trim() },
  }));
}

type Options = {
  /** Repositório aberto na aba ativa (só ele é atualizado). */
  repoPath: () => string | null;
  isBusy: (repoPath: string) => boolean;
  onFetched: (repoPath: string) => void;
};

/** Busca o remoto de tempos em tempos, em silêncio, enquanto a janela está visível. */
export function useAutoFetch(options: Options) {
  const [ready, setReady] = createSignal(false);
  let running = false;
  /** Repositórios sem remoto: confere de novo só no próximo intervalo. */
  const withoutRemote = new Map<string, number>();

  const tick = async () => {
    const repoPath = options.repoPath();
    if (!ready() || !repoPath || !minutes() || running) return;
    if (document.visibilityState !== "visible" || options.isBusy(repoPath)) return;

    const last = statuses()[repoPath];
    const wait = minutes() * 60_000 * 2 ** Math.min(last?.failures ?? 0, MAX_BACKOFF);
    const checked = last?.at ?? withoutRemote.get(repoPath);
    if (checked && Date.now() - checked < wait) return;

    running = true;
    try {
      const { remoteUrl, provider, token } = await remoteAuth(repoPath);
      if (!remoteUrl) {
        withoutRemote.set(repoPath, Date.now());
        return;
      }
      await fetchRepo(repoPath, "origin", token, provider, { background: true });
      markFetched(repoPath);
      options.onFetched(repoPath);
    } catch (error) {
      console.warn(`Fetch automático de ${repoPath} falhou:`, error);
      markFetched(repoPath, error);
    } finally {
      running = false;
    }
  };

  onMount(async () => {
    const saved = await loadAutoFetchMinutes().catch(() => null);
    if (saved !== null && AUTO_FETCH_OPTIONS.includes(saved)) setMinutes(saved);
    setReady(true);
  });

  // Ao abrir ou trocar de aba, e ao mudar o intervalo, busca logo se já estiver na hora.
  createEffect(on([ready, options.repoPath, minutes], () => void tick()));

  const onFocus = () => void tick();
  const timer = window.setInterval(onFocus, TICK);
  window.addEventListener("focus", onFocus);
  onCleanup(() => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
  });
}
