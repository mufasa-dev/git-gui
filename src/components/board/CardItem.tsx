import { createEffect, createResource, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { azureService } from "../../services/azure";
import { githubService } from "../../services/github";
import { GitProvider } from "../../utils/gitProvider";
import CardDetailsTab from "./CardDetailsTab";
import CardHistoryTab from "./CardHistoryTab";
import { useApp } from "../../context/AppContext";
import Dialog from "../ui/Dialog";
import { CommitDetails } from "../commits/CommitDetails";
import { getCommitDetails } from "../../services/gitService";
import AuthenticatedAvatar from "../PullRequest/AuthenticatedAvatar";
import { openBrowser } from "../../services/openService";
import { notify } from "../../utils/notifications";
import { formatRelativeDate } from "../../utils/date";
import { cardTone, CARD_TONES } from "./cardTone";

type CardDetailViewProps = {
  cardId: string | number;
  provider: GitProvider;
  organization: string;
  repoName: string;
  repoPath: string;
  onClose: () => void;
};

type Tab = "details" | "history";

export default function CardDetailView(props: CardDetailViewProps) {
  const { t, locale } = useApp();
  const [currentCardId, setCurrentCardId] = createSignal<string | number>(props.cardId);
  /** Cards abertos antes (navegando por itens relacionados), para o botão "voltar". */
  const [backStack, setBackStack] = createSignal<(string | number)[]>([]);
  const [showModalCommitDetails, setModalCommitDetails] = createSignal(false);
  const [selectedCommit, setSelectedCommit] = createSignal<any>(null);
  const [openingCommit, setOpeningCommit] = createSignal(false);
  const [activeTab, setActiveTab] = createSignal<Tab>("details");

  createEffect(on(() => props.cardId, (id) => {
    setCurrentCardId(id);
    setBackStack([]);
  }, { defer: true }));

  const [cardData, { refetch }] = createResource(
    () => ({ id: currentCardId(), provider: props.provider }),
    async ({ id, provider }) => {
      if (provider === "github") {
        return await githubService.getUnifiedIssue(props.organization, props.repoName, Number(id));
      }
      return await azureService.getUnifiedWorkItem(props.organization, props.repoName, Number(id));
    }
  );

  /** Último card carregado: continua na tela (esmaecido) enquanto o próximo carrega. */
  const card = () => (cardData.error ? undefined : cardData.latest);
  const isRefreshing = () => cardData.loading && !!card();

  async function selectCommit(hash: string) {
    if (openingCommit()) return;
    setOpeningCommit(true);
    try {
      const details = await getCommitDetails(props.repoPath, hash);
      setSelectedCommit({ ...details, _ts: Date.now() });
      setModalCommitDetails(true);
    } catch (error) {
      notify.error(t("error").error, String(error));
    } finally {
      setOpeningCommit(false);
    }
  }

  const handleNavigateToTask = (taskId: string | number) => {
    if (String(taskId) === String(currentCardId())) return;
    setBackStack((stack) => [...stack, currentCardId()]);
    setCurrentCardId(taskId);
    setActiveTab("details");
  };

  const goBack = () => {
    const stack = backStack();
    if (!stack.length) return;
    setBackStack(stack.slice(0, -1));
    setCurrentCardId(stack[stack.length - 1]);
    setActiveTab("details");
  };

  const providerLabel = () => (props.provider === "github" ? "GitHub" : "Azure DevOps");
  const providerIcon = () => (props.provider === "github" ? "fa-brands fa-github" : "fa-brands fa-microsoft");

  const webUrl = () => {
    const data = card();
    if (!data) return "";
    if (data.htmlUrl) return data.htmlUrl;
    if (props.provider === "azure") {
      return `https://dev.azure.com/${encodeURIComponent(props.organization)}/${encodeURIComponent(props.repoName)}/_workitems/edit/${data.number}`;
    }
    return "";
  };

  const relative = (date?: string) => (date ? formatRelativeDate(date, t, locale()) : "");

  const copyNumber = async () => {
    try {
      await navigator.clipboard.writeText(`#${card()?.number ?? currentCardId()}`);
      notify.info(t("board").details, t("board").copied);
    } catch { /* área de transferência indisponível */ }
  };

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !showModalCommitDetails()) props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  const tone = () => CARD_TONES[cardTone(card()?.state)];

  return (
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={props.onClose}>
      <div
        class="relative flex h-[92vh] w-full max-w-[1500px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Faixa no topo na cor do estado + barra de carregamento ao trocar de card */}
        <div class="relative h-1 shrink-0 overflow-hidden" classList={{ [`bg-gradient-to-r ${tone().bar}`]: !!card(), "bg-gray-200 dark:bg-gray-700": !card() }}>
          <Show when={cardData.loading}>
            <div class="code-search-progress absolute inset-y-0 w-1/3 rounded-full bg-blue-500" />
          </Show>
        </div>

        {/* Barra superior: provedor, número, ações */}
        <div class="flex shrink-0 items-center gap-2 border-b border-gray-200 bg-gray-50 px-5 py-2.5 dark:border-gray-700 dark:bg-gray-800">
          <Show when={backStack().length > 0}>
            <button
              type="button"
              onClick={goBack}
              class="mr-1 inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
              title={t("board").back_to.replace("{{id}}", String(backStack()[backStack().length - 1]))}
            >
              <i class="fa-solid fa-arrow-left text-[11px]" />
              #{backStack()[backStack().length - 1]}
            </button>
          </Show>
          <span class="inline-flex items-center gap-1.5 rounded-lg bg-gray-200/70 px-2 py-1 text-xs font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            <i class={`${providerIcon()} text-[13px]`} />
            {providerLabel()}
          </span>
          <button
            type="button"
            onClick={() => void copyNumber()}
            title={t("board").copy_id}
            class="group inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-xs font-bold text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100"
          >
            #{cardData.loading ? currentCardId() : (card()?.number ?? currentCardId())}
            <i class="fa-regular fa-copy text-[10px] opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
          <span class="min-w-0 flex-1 truncate text-xs text-gray-400">
            {props.organization} / {props.repoName}
          </span>

          <Show when={webUrl()}>
            <button
              type="button"
              onClick={() => void openBrowser(webUrl()).catch((error) => notify.error(t("error").error, String(error)))}
              class="inline-flex h-8 items-center gap-2 rounded-lg border border-gray-300 px-3 text-xs font-semibold text-gray-700 transition-colors hover:border-blue-500 hover:bg-blue-500 hover:text-white dark:border-gray-600 dark:text-gray-200"
            >
              <i class="fa-solid fa-arrow-up-right-from-square text-[11px]" />
              {t("board").open_in.replace("{{provider}}", providerLabel())}
            </button>
          </Show>
          <button
            type="button"
            onClick={props.onClose}
            aria-label={t("common").close ?? "Fechar"}
            class="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-red-500/10 hover:text-red-500 dark:text-gray-300 dark:hover:bg-red-500/20 dark:hover:text-red-400"
          >
            <i class="fa-solid fa-xmark" />
          </button>
        </div>

        {/* Carregando pela primeira vez */}
        <Show when={!card() && cardData.loading}>
          <CardSkeleton label={t("board").loading_card.replace("{{id}}", String(currentCardId()))} />
        </Show>

        {/* Erro */}
        <Show when={cardData.error && !cardData.loading}>
          <div class="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <div class="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-2xl text-red-500">
              <i class="fa-solid fa-triangle-exclamation" />
            </div>
            <div class="space-y-1">
              <p class="text-base font-semibold text-gray-800 dark:text-gray-100">{t("board").load_error}</p>
              <p class="max-w-lg break-words text-sm text-gray-500 dark:text-gray-400">{String(cardData.error)}</p>
            </div>
            <div class="flex gap-2">
              <button type="button" onClick={() => void refetch()}
                class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500">
                <i class="fa-solid fa-rotate-right" />{t("board").retry}
              </button>
              <Show when={backStack().length > 0}>
                <button type="button" onClick={goBack}
                  class="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                  <i class="fa-solid fa-arrow-left" />{t("board").back_to.replace("{{id}}", String(backStack()[backStack().length - 1]))}
                </button>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={card()} keyed>
          {(data: any) => (
            <div class="flex min-h-0 flex-1 flex-col transition-opacity" classList={{ "pointer-events-none opacity-50": isRefreshing() }}>
              {/* Cabeçalho do card */}
              <div class="shrink-0 px-6 pt-5">
                <div class="flex items-start gap-3">
                  <span class={`mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ring-1 ring-inset ${tone().pill}`}>
                    <span class={`h-1.5 w-1.5 rounded-full ${tone().dot}`} />
                    {data.state}
                  </span>
                  <h1 class="min-w-0 flex-1 text-2xl font-bold leading-tight text-gray-900 dark:text-white">{data.title}</h1>
                </div>

                <div class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-500 dark:text-gray-400">
                  <span class="inline-flex items-center gap-2">
                    <Show when={data.assignee} fallback={
                      <span class="flex h-6 w-6 items-center justify-center rounded-full bg-gray-200 text-gray-400 dark:bg-gray-700"><i class="fa-solid fa-user text-[10px]" /></span>
                    }>
                      <AuthenticatedAvatar
                        src={data.assignee?.avatarUrl || ""}
                        alt={data.assignee?.name}
                        fallbackName={data.assignee?.name}
                        class="h-6 w-6 rounded-full"
                      />
                    </Show>
                    <span class="text-gray-400">{t("board").assignee}:</span>
                    <span class="font-semibold text-gray-700 dark:text-gray-200">{data.assignee?.name || t("board").no_assignee}</span>
                  </span>

                  <span class="inline-flex items-center gap-1.5" title={new Date(data.createdAt).toLocaleString()}>
                    <i class="fa-regular fa-calendar-plus" />
                    {t("board").created_by.replace("{{user}}", data.author?.name || "—")} · {relative(data.createdAt)}
                  </span>

                  <Show when={data.updatedAt}>
                    <span class="inline-flex items-center gap-1.5" title={new Date(data.updatedAt!).toLocaleString()}>
                      <i class="fa-regular fa-clock" />
                      {t("board").updated.replace("{{date}}", relative(data.updatedAt))}
                    </span>
                  </Show>

                  <Show when={data.subIssues?.total > 0}>
                    <span class="inline-flex items-center gap-2" title={`${data.subIssues.completed} / ${data.subIssues.total}`}>
                      <i class="fa-solid fa-list-check" />
                      {t("board").sub_items}
                      <span class="h-1.5 w-24 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                        <span class="block h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400" style={{ width: `${data.subIssues.percent ?? 0}%` }} />
                      </span>
                      <span class="font-semibold tabular-nums text-gray-700 dark:text-gray-200">{data.subIssues.completed}/{data.subIssues.total}</span>
                    </span>
                  </Show>
                </div>

                <Show when={data.tags?.length > 0}>
                  <div class="mt-3 flex flex-wrap gap-1.5">
                    <For each={data.tags}>
                      {(tag: string) => (
                        <span class="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-medium text-gray-600 ring-1 ring-inset ring-gray-200 dark:bg-gray-700/60 dark:text-gray-300 dark:ring-gray-600/50">
                          <i class="fa-solid fa-tag text-[9px] opacity-60" />{tag}
                        </span>
                      )}
                    </For>
                  </div>
                </Show>

                {/* Abas */}
                <div class="mt-4 flex items-center gap-1 border-b border-gray-200 dark:border-gray-700">
                  <For each={[
                    { id: "details" as Tab, icon: "fa-circle-info", label: t("board").details },
                    { id: "history" as Tab, icon: "fa-clock-rotate-left", label: t("file").history },
                  ]}>
                    {(tab) => (
                      <button
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        class="relative -mb-px inline-flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-sm font-semibold transition-colors"
                        classList={{
                          "border-blue-500 text-gray-900 dark:text-white": activeTab() === tab.id,
                          "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200": activeTab() !== tab.id,
                        }}
                      >
                        <i class={`fa-solid ${tab.icon} text-xs`} classList={{ "text-blue-500": activeTab() === tab.id }} />
                        {tab.label}
                        <Show when={tab.id === "details" && data.comments?.length}>
                          <span class="rounded-full bg-gray-200 px-1.5 text-[10px] font-bold text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                            <i class="fa-regular fa-comment mr-0.5" />{data.comments.length}
                          </span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>

              {/* Conteúdo das abas */}
              <div class="min-h-0 flex-1 overflow-hidden px-6 pb-5">
                <Show when={activeTab() === "details"}>
                  <CardDetailsTab
                    card={data}
                    organization={props.organization}
                    repoPath={props.repoPath}
                    repoName={props.repoName}
                    provider={props.provider}
                    onNavigateTask={handleNavigateToTask}
                    openCommit={selectCommit}
                  />
                </Show>
                <Show when={activeTab() === "history"}>
                  <CardHistoryTab
                    cardId={data.number}
                    organization={props.organization}
                    repoPath={props.repoPath}
                    repoName={props.repoName}
                    provider={props.provider}
                    onNavigateTask={handleNavigateToTask}
                    openCommit={selectCommit}
                  />
                </Show>
              </div>
            </div>
          )}
        </Show>

        {/* Trocando para outro card (item relacionado / voltar) */}
        <Show when={isRefreshing()}>
          <div class="pointer-events-none absolute inset-x-0 top-28 z-10 flex justify-center">
            <div class="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white/95 px-5 py-3 text-sm font-medium text-gray-700 shadow-xl dark:border-gray-600 dark:bg-gray-800/95 dark:text-gray-200">
              <span class="h-5 w-5 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
              {t("board").loading_card.replace("{{id}}", String(currentCardId()))}
            </div>
          </div>
        </Show>

        {/* Abrindo os detalhes de um commit */}
        <Show when={openingCommit()}>
          <div class="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-gray-900/90 px-4 py-2 text-xs font-medium text-white shadow-lg dark:bg-gray-950/90">
            <i class="fa-solid fa-circle-notch animate-spin text-blue-400" />{t("common").loading}
          </div>
        </Show>
      </div>

      <Show when={showModalCommitDetails()}>
        <div onClick={(e) => e.stopPropagation()}>
          <Dialog open={true}
            title={t("commits").details}
            onClose={() => setModalCommitDetails(false)}
            bodyClass="p-0 h-full"
            width={"calc(100vw - 40px)"}
            height={"calc(100vh - 100px)"}>
            <CommitDetails
              commit={selectedCommit()}
              repoName={props.repoName}
              repoPath={props.repoPath}
              branch={""} openParent={false}
              selectCommit={selectCommit}
              provider={props.provider}
              org={props.organization}
              isLogged={true}
            />
          </Dialog>
        </div>
      </Show>
    </div>
  );
}

/** Esqueleto do card enquanto carrega pela primeira vez. */
function CardSkeleton(props: { label: string }) {
  const bar = "rounded-md bg-gray-200 dark:bg-gray-700/70";
  return (
    <div class="relative flex min-h-0 flex-1 flex-col px-6 pt-5">
      <div class="animate-pulse">
        <div class="flex items-center gap-3">
          <div class={`h-6 w-20 rounded-full ${bar}`} />
          <div class={`h-7 w-2/3 ${bar}`} />
        </div>
        <div class="mt-4 flex gap-4">
          <div class={`h-4 w-40 ${bar}`} />
          <div class={`h-4 w-52 ${bar}`} />
          <div class={`h-4 w-32 ${bar}`} />
        </div>
        <div class="mt-6 h-px bg-gray-200 dark:bg-gray-700" />
        <div class="mt-5 grid grid-cols-4 gap-6">
          <div class="col-span-3 space-y-3">
            <div class={`h-40 ${bar}`} />
            <div class={`h-16 ${bar}`} />
            <div class={`h-16 ${bar}`} />
          </div>
          <div class={`h-64 ${bar}`} />
        </div>
      </div>
      <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div class="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white/95 px-5 py-3 text-sm font-medium text-gray-700 shadow-xl dark:border-gray-600 dark:bg-gray-800/95 dark:text-gray-200">
          <span class="h-5 w-5 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          {props.label}
        </div>
      </div>
    </div>
  );
}
