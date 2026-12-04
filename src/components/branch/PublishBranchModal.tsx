import { createSignal, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { getBranchPublishState, pushRepo } from "../../services/gitService";
import { azureService } from "../../services/azure";
import { githubService } from "../../services/github";
import { notify } from "../../utils/notifications";
import { useApp } from "../../context/AppContext";

type PublishRequest = {
  repoPath: string;
  branch: string;
  provider?: string | null;
  hasRemote: boolean;
  onReady: () => void | Promise<void>;
  refreshBranches?: (repoPath: string) => Promise<void>;
};

const [pending, setPending] = createSignal<PublishRequest | null>(null);

/**
 * Garante que a branch existe no remoto antes de continuar. Se já existir,
 * chama `onReady` na hora; se não, abre o aviso com o botão "Publicar".
 */
export async function ensureBranchPublished(options: Omit<PublishRequest, "hasRemote">) {
  let state;
  try {
    state = await getBranchPublishState(options.repoPath, options.branch);
  } catch (error) {
    console.error("Não foi possível verificar se a branch está publicada:", error);
    await options.onReady();
    return;
  }
  if (state.published) {
    await options.onReady();
    return;
  }
  setPending({ ...options, hasRemote: state.hasRemote });
}

async function tokenFor(provider?: string | null) {
  if (provider === "azure") return (await azureService.getToken()) || "";
  if (provider === "github") return (await githubService.getToken()) || "";
  return "";
}

/** Renderize uma vez (na página do repositório). */
export function PublishBranchModal() {
  const { t } = useApp();
  const [publishing, setPublishing] = createSignal(false);

  const close = () => {
    if (!publishing()) setPending(null);
  };

  const publish = async () => {
    const request = pending();
    if (!request || publishing()) return;
    setPublishing(true);
    try {
      await pushRepo(request.repoPath, "origin", request.branch, await tokenFor(request.provider), request.provider ?? undefined, false);
      notify.success(t("publish").published_title, t("publish").published_message.replace("{{branch}}", request.branch));
      setPending(null);
      await request.refreshBranches?.(request.repoPath).catch(() => undefined);
      await request.onReady();
    } catch (error) {
      notify.error(t("publish").error_title, String(error));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Dialog
      open={pending() !== null}
      title={t("publish").title}
      icon="fa-solid fa-cloud-arrow-up"
      iconColor="text-amber-600 dark:text-amber-300"
      width="460px"
      panelClass="max-w-[calc(100vw-2rem)]"
      bodyClass="p-0"
      onClose={close}
    >
      <div class="text-gray-700 dark:text-gray-200" onKeyDown={(event) => event.key === "Escape" && close()}>
        <div class="flex gap-3 px-6 pt-5 pb-6">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <i class="fa-solid fa-triangle-exclamation"></i>
          </span>
          <div class="flex min-w-0 flex-col gap-2 text-sm leading-relaxed">
            <p>
              {t("publish").message_before}{" "}
              <span class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-900 dark:bg-gray-900/60 dark:text-gray-100">{pending()?.branch}</span>{" "}
              {t("publish").message_after}
            </p>
            <Show when={pending()?.hasRemote} fallback={
              <p class="text-red-500">{t("publish").no_remote}</p>
            }>
              <p class="text-xs text-gray-500 dark:text-gray-400">{t("publish").hint}</p>
            </Show>
          </div>
        </div>
        <div class="flex items-center justify-end gap-2 border-t border-gray-200 px-6 py-4 dark:border-gray-700">
          <button
            type="button"
            onClick={close}
            disabled={publishing()}
            class="rounded-lg px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60"
          >
            {t("common").cancel}
          </button>
          <button
            type="button"
            onClick={publish}
            disabled={publishing() || !pending()?.hasRemote}
            autofocus
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <i class={publishing() ? "fa-solid fa-circle-notch animate-spin" : "fa-solid fa-cloud-arrow-up"}></i>
            {publishing() ? t("publish").publishing : t("publish").publish_and_continue}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
