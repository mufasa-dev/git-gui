import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import { useApp } from "../../context/AppContext";

/** Página de releases, usada quando a instalação automática não é possível. */
const RELEASES_URL = "https://github.com/mufasa-dev/git-gui/releases/latest";

/** Primeira verificação logo depois de abrir o app; depois, a cada 6 horas. */
const FIRST_CHECK_DELAY_MS = 5_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

type Phase = "available" | "downloading" | "installing" | "error";

function openInBrowser(url: string) {
  void invoke("open_browser", { url }).catch((error) => console.error("Não foi possível abrir o link:", error));
}

/**
 * Procura uma versão nova nas releases do GitHub e oferece a atualização.
 * O download e a instalação só começam quando o usuário clica em "Atualizar".
 */
export default function UpdateNotifier() {
  const { t } = useApp();
  const [update, setUpdate] = createSignal<Update | null>(null);
  const [phase, setPhase] = createSignal<Phase>("available");
  const [progress, setProgress] = createSignal<number | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [showNotes, setShowNotes] = createSignal(false);

  // Versão que o usuário dispensou com "Depois": não insiste de novo nesta sessão.
  let dismissedVersion: string | null = null;
  let busy = false;

  const runCheck = async () => {
    if (busy || update()) return;
    busy = true;
    try {
      const found = await check();
      if (found && found.version !== dismissedVersion) {
        setPhase("available");
        setError(null);
        setProgress(null);
        setUpdate(found);
      }
    } catch (err) {
      // Sem internet, release sem latest.json etc.: tenta de novo no próximo ciclo.
      console.warn("[updater] Não foi possível verificar atualizações:", err);
    } finally {
      busy = false;
    }
  };

  onMount(() => {
    // Em `tauri dev` não há o que atualizar.
    if (import.meta.env.DEV) return;
    const first = setTimeout(runCheck, FIRST_CHECK_DELAY_MS);
    const interval = setInterval(runCheck, CHECK_INTERVAL_MS);
    onCleanup(() => {
      clearTimeout(first);
      clearInterval(interval);
    });
  });

  const dismiss = () => {
    dismissedVersion = update()?.version ?? null;
    setUpdate(null);
  };

  const install = async () => {
    const current = update();
    if (!current) return;

    setPhase("downloading");
    setError(null);
    let total = 0;
    let downloaded = 0;

    try {
      await current.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          setProgress(total ? 0 : null);
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total) setProgress(Math.min(100, Math.round((downloaded / total) * 100)));
        } else if (event.event === "Finished") {
          setPhase("installing");
        }
      });
      // No Windows o instalador já fecha o app; nos outros sistemas reiniciamos.
      await relaunch();
    } catch (err) {
      console.error("[updater] Falha ao instalar a atualização:", err);
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    }
  };

  return (
    <Show when={update()}>
      {(u) => (
        <div class="fixed bottom-4 left-4 z-[80] w-[340px] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-2xl overflow-hidden">
          <div class="flex items-start gap-3 p-4">
            <div class="w-9 h-9 shrink-0 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center">
              <i class={phase() === "error" ? "fa-solid fa-triangle-exclamation text-amber-500" : "fa-solid fa-arrow-up-from-bracket"}></i>
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-sm font-bold text-gray-900 dark:text-white">
                {t("updater").available_title}
              </p>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {t("updater").version_line} <span class="font-mono font-semibold text-gray-700 dark:text-gray-200">{u().version}</span>
                <span class="opacity-70"> ({t("updater").current} {u().currentVersion})</span>
              </p>

              <Show when={u().body && phase() === "available"}>
                <button
                  type="button"
                  onClick={() => setShowNotes(!showNotes())}
                  class="mt-1 text-[11px] font-semibold text-blue-500 hover:underline"
                >
                  {showNotes() ? t("updater").hide_notes : t("updater").show_notes}
                </button>
                <Show when={showNotes()}>
                  <pre class="mt-2 max-h-40 overflow-y-auto custom-scrollbar whitespace-pre-wrap text-[11px] leading-relaxed text-gray-600 dark:text-gray-300 font-sans bg-gray-50 dark:bg-gray-900/60 rounded-lg p-2">
                    {u().body}
                  </pre>
                </Show>
              </Show>

              <Show when={phase() === "downloading" || phase() === "installing"}>
                <div class="mt-3">
                  <div class="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                    <div
                      class={`h-full bg-blue-500 transition-all ${progress() === null ? "w-1/3 animate-pulse" : ""}`}
                      style={progress() !== null ? { width: `${progress()}%` } : undefined}
                    />
                  </div>
                  <p class="mt-1.5 text-[11px] text-gray-500">
                    {phase() === "installing"
                      ? t("updater").installing
                      : `${t("updater").downloading}${progress() !== null ? ` ${progress()}%` : "..."}`}
                  </p>
                </div>
              </Show>

              <Show when={phase() === "error"}>
                <p class="mt-2 text-[11px] text-red-500 leading-relaxed">
                  {t("updater").install_failed}
                  <Show when={error()}>
                    <span class="block opacity-70 font-mono break-words">{error()}</span>
                  </Show>
                </p>
              </Show>
            </div>

            <Show when={phase() === "available" || phase() === "error"}>
              <button
                type="button"
                onClick={dismiss}
                title={t("updater").later}
                class="text-gray-400 hover:text-gray-700 dark:hover:text-white"
              >
                <i class="fa-solid fa-xmark"></i>
              </button>
            </Show>
          </div>

          <Show when={phase() === "available"}>
            <div class="flex gap-2 px-4 pb-4">
              <button
                type="button"
                onClick={dismiss}
                class="flex-1 py-2 text-xs font-bold rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                {t("updater").later}
              </button>
              <button
                type="button"
                onClick={install}
                class="flex-1 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors flex items-center justify-center gap-1.5"
              >
                <i class="fa-solid fa-download"></i>
                {t("updater").update_now}
              </button>
            </div>
          </Show>

          <Show when={phase() === "error"}>
            <div class="flex gap-2 px-4 pb-4">
              <button
                type="button"
                onClick={() => openInBrowser(RELEASES_URL)}
                class="flex-1 py-2 text-xs font-bold rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <i class="fa-brands fa-github mr-1"></i>
                {t("updater").download_manually}
              </button>
              <button
                type="button"
                onClick={install}
                class="flex-1 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                {t("updater").retry}
              </button>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}
