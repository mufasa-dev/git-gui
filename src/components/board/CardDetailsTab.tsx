import { createResource, createSignal, Show, For, JSX } from "solid-js";
import { azureService } from "../../services/azure";
import MarkdownViewer from "../ui/MarkdownViewer";
import CommitMessage from "../ui/CommitMessage";
import { useApp } from "../../context/AppContext";
import { githubService } from "../../services/github";
import AuthenticatedAvatar from "../PullRequest/AuthenticatedAvatar";
import { formatDate, formatRelativeDate } from "../../utils/date";

type CardDetailsTabProps = {
  card: any;
  organization: string;
  repoPath: string;
  repoName: string;
  provider: string;
  onNavigateTask: (id: string | number) => void;
  openCommit: (hash: string) => void;
};

/** Abre automaticamente as seções quando há poucos itens (evita muitas chamadas à API). */
const AUTO_OPEN_LIMIT = 10;

export default function CardDetailsTab(props: CardDetailsTabProps) {
  const { t, locale } = useApp();
  const relatedCount = () => props.card?.relatedReferences?.length || 0;
  const commitsCount = () => props.card?.commitsReferences?.length || 0;
  const [showRelated, setShowRelated] = createSignal(relatedCount() > 0 && relatedCount() <= AUTO_OPEN_LIMIT);
  const [showCommits, setShowCommits] = createSignal(commitsCount() > 0 && commitsCount() <= AUTO_OPEN_LIMIT);

  const [relatedItems] = createResource(
    () => {
      const refs = props.card?.relatedReferences;
      return showRelated() && refs && refs.length > 0 ? refs : null;
    },
    async (references) => {
      if (!references || references.length === 0) return [];
      const ids = references.map((ref: any) => ref.id);
      try {
        const details = props.provider == "azure"
          ? await azureService.getTasksDetails(props.organization, props.repoName, ids)
          : await githubService.getTasksDetails(props.organization, props.repoName, ids);

        return references.map((ref: any) => {
          const detail = details.find((d: any) => String(d.id) === String(ref.id));
          const isParent = ref.type === "Parent";
          return {
            id: ref.id,
            title: detail?.title || `Item #${ref.id}`,
            isParent,
            typeLabel: isParent ? t("board").parent : t("board").child,
          };
        });
      } catch (err) {
        console.error("Erro ao buscar detalhes das relações:", err);
        return [];
      }
    }
  );

  const [commitsDetails] = createResource(
    () => {
      const refs = props.card?.commitsReferences;
      return showCommits() && refs && refs.length > 0 ? refs : null;
    },
    async (hashes: string[]) => {
      if (!hashes) return [];
      const results = await Promise.allSettled(hashes.map((hash: string) =>
        props.provider == "azure"
          ? azureService.getCommitDetails(props.organization, props.repoName, props.repoName, hash)
          : githubService.getCommitDetails(props.organization, props.repoName, hash)
      ));
      return results
        .map((r, i) => (r.status === "fulfilled" && r.value ? r.value : { id: hashes[i], message: "" }))
        .filter((c: any) => c?.id);
    }
  );

  const relative = (date?: string) => (date ? formatRelativeDate(date, t, locale()) : "");

  const Spinner = () => (
    <div class="flex items-center gap-2 px-3 py-3 text-xs text-gray-400">
      <i class="fa-solid fa-circle-notch animate-spin text-blue-500" />{t("common").loading}
    </div>
  );

  const Avatar = (p: { user?: { name?: string; avatarUrl?: string; email?: string }; size: string }) => (
    <Show when={p.user?.avatarUrl} fallback={
      <span class={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-500 text-[11px] font-bold uppercase text-white ${p.size}`}>
        {(p.user?.name || "?").trim().charAt(0)}
      </span>
    }>
      <AuthenticatedAvatar
        src={p.user?.avatarUrl || ""}
        alt={p.user?.name}
        email={p.user?.email || ""}
        fallbackName={p.user?.name}
        class={`shrink-0 rounded-full ${p.size}`}
      />
    </Show>
  );

  const Section = (p: { icon: string; title: string; count?: number; children: JSX.Element }) => (
    <section class="flex flex-col gap-3">
      <h3 class="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        <i class={`${p.icon} text-blue-500`} />
        {p.title}
        <Show when={p.count !== undefined}>
          <span class="rounded-full bg-gray-200 px-1.5 py-px text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">{p.count}</span>
        </Show>
      </h3>
      {p.children}
    </section>
  );

  const Prop = (p: { label: string; children: JSX.Element; block?: boolean }) => (
    <div class={p.block ? "flex flex-col gap-1" : "flex items-center justify-between gap-3"}>
      <span class="text-[11px] font-medium text-gray-500 dark:text-gray-400">{p.label}</span>
      <div class="min-w-0 text-xs font-semibold text-gray-800 dark:text-gray-100">{p.children}</div>
    </div>
  );

  const Accordion = (p: { icon: string; title: string; count: number; open: boolean; toggle: () => void; children: JSX.Element }) => (
    <div class="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900/40">
      <button
        type="button"
        onClick={p.toggle}
        disabled={p.count === 0}
        class="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs font-bold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent dark:text-gray-200 dark:hover:bg-gray-800/60"
      >
        <i class={`${p.icon} w-4 text-center text-gray-400`} />
        <span class="flex-1">{p.title}</span>
        <span class="rounded-full bg-gray-100 px-1.5 py-px text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">{p.count}</span>
        <Show when={p.count > 0}>
          <i class={`fa-solid fa-chevron-down text-[10px] text-gray-400 transition-transform ${p.open ? "rotate-180" : ""}`} />
        </Show>
      </button>
      <Show when={p.open && p.count > 0}>
        <div class="max-h-64 overflow-y-auto border-t border-gray-100 p-1.5 dark:border-gray-700/70">{p.children}</div>
      </Show>
    </div>
  );

  return (
    <div class="grid h-full grid-cols-1 gap-6 overflow-y-auto pt-5 pr-1 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* Coluna principal */}
      <div class="flex min-w-0 flex-col gap-7 pb-6">
        <Section icon="fa-solid fa-align-left" title={t("common").description}>
          <div class="rounded-xl border border-gray-200 bg-white p-5 text-gray-800 shadow-sm dark:border-gray-700 dark:bg-gray-900/50 dark:text-gray-200">
            <Show
              when={props.card.description && props.card.description.trim()}
              fallback={
                <div class="flex flex-col items-center gap-2 py-6 text-center text-sm text-gray-400">
                  <i class="fa-regular fa-file-lines text-2xl opacity-60" />
                  {t("board").no_description}
                </div>
              }
            >
              <MarkdownViewer content={props.card.description} />
            </Show>
          </div>
        </Section>

        <Section icon="fa-regular fa-comments" title={t("board").discuss} count={props.card.comments?.length || 0}>
          <Show
            when={props.card.comments?.length}
            fallback={
              <div class="rounded-xl border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-400 dark:border-gray-700">
                {t("board").no_comments}
              </div>
            }
          >
            <ol class="relative flex flex-col gap-4 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-gray-200 dark:before:bg-gray-700">
              <For each={props.card.comments}>
                {(comment: any) => (
                  <li class="relative flex gap-3">
                    <div class="z-[1] rounded-full ring-4 ring-white dark:ring-gray-800">
                      <Avatar user={comment.author} size="h-8 w-8" />
                    </div>
                    <div class="min-w-0 flex-1 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900/50">
                      <div class="flex items-center gap-2 border-b border-gray-100 bg-gray-50 px-4 py-2 text-xs dark:border-gray-700/70 dark:bg-gray-800/60">
                        <span class="font-semibold text-gray-800 dark:text-gray-100">{comment.author?.name}</span>
                        <span class="text-gray-400" title={new Date(comment.createdAt).toLocaleString()}>· {relative(comment.createdAt)}</span>
                      </div>
                      <div class="px-4 py-3 text-sm text-gray-700 dark:text-gray-300">
                        <MarkdownViewer content={comment.text} />
                      </div>
                    </div>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </Section>
      </div>

      {/* Coluna lateral */}
      <aside class="flex flex-col gap-3 self-start pb-6">
        <div class="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900/40">
          <h4 class="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:border-gray-700/70 dark:text-gray-400">
            <i class="fa-solid fa-sliders text-blue-500" />{t("board").properties}
          </h4>
          <div class="flex flex-col gap-3 p-4">
            <Prop label={t("board").original_creator}>
              <span class="flex items-center gap-2">
                <Avatar user={props.card.author} size="h-5 w-5" />
                <span class="truncate">{props.card.author?.name || "—"}</span>
              </span>
            </Prop>
            <Prop label={t("board").assignee}>
              <span class="flex items-center gap-2">
                <Show when={props.card.assignee} fallback={<span class="font-normal italic text-gray-400">{t("board").no_assignee}</span>}>
                  <Avatar user={props.card.assignee} size="h-5 w-5" />
                  <span class="truncate">{props.card.assignee?.name}</span>
                </Show>
              </span>
            </Prop>
            <div class="h-px bg-gray-100 dark:bg-gray-700/70" />
            <Prop label={t("board").priority}>
              <Show when={props.card.priority != null} fallback={<span class="text-gray-400">—</span>}>
                <span
                  class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold"
                  classList={{
                    "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400": Number(props.card.priority) === 1,
                    "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400": Number(props.card.priority) === 2,
                    "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300": Number(props.card.priority) > 2 || Number.isNaN(Number(props.card.priority)),
                  }}
                >
                  <i class="fa-solid fa-flag text-[9px]" />P{props.card.priority}
                </span>
              </Show>
            </Prop>
            <Prop label={t("board").effort}>
              <span classList={{ "text-gray-400": !props.card.effort }}>{props.card.effort || "—"}</span>
            </Prop>
            <Show when={props.card.areaPath}>
              <Prop label={t("board").area} block>
                <span class="block truncate rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium dark:bg-gray-800" title={props.card.areaPath}>
                  <i class="fa-solid fa-layer-group mr-1.5 text-gray-400" />{props.card.areaPath}
                </span>
              </Prop>
            </Show>
            <Show when={props.card.iterationPath}>
              <Prop label={t("board").iteration} block>
                <span class="block truncate rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium dark:bg-gray-800" title={props.card.iterationPath}>
                  <i class="fa-solid fa-arrows-spin mr-1.5 text-gray-400" />{props.card.iterationPath}
                </span>
              </Prop>
            </Show>
            <div class="h-px bg-gray-100 dark:bg-gray-700/70" />
            <Prop label={t("common").created_at}>
              <span class="font-medium" title={new Date(props.card.createdAt).toLocaleString()}>{formatDate(props.card.createdAt, locale())}</span>
            </Prop>
            <Show when={props.card.updatedAt}>
              <Prop label={t("board").updated_at}>
                <span class="font-medium" title={new Date(props.card.updatedAt).toLocaleString()}>{relative(props.card.updatedAt)}</span>
              </Prop>
            </Show>
          </div>
        </div>

        <Accordion icon="fa-solid fa-diagram-project" title={t("board").related_work} count={relatedCount()} open={showRelated()} toggle={() => setShowRelated(!showRelated())}>
          <Show when={!relatedItems.loading} fallback={<Spinner />}>
            <For each={relatedItems()} fallback={<div class="p-3 text-center text-[11px] italic text-gray-400">{t("board").no_links}</div>}>
              {(item) => (
                <button
                  type="button"
                  onClick={() => props.onNavigateTask(item.id)}
                  class="group flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-800"
                >
                  <i class={`fa-solid mt-0.5 text-[11px] ${item.isParent ? "fa-arrow-turn-up text-amber-500" : "fa-arrow-turn-down text-purple-500"}`} />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono text-[11px] font-bold text-gray-400 group-hover:text-blue-500">#{item.id}</span>
                      <span class={`rounded px-1 text-[9px] font-bold uppercase ${item.isParent
                        ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
                        : "bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-400"}`}>{item.typeLabel}</span>
                    </div>
                    <p class="mt-0.5 line-clamp-2 text-xs font-medium text-gray-700 group-hover:text-gray-900 dark:text-gray-300 dark:group-hover:text-white">{item.title}</p>
                  </div>
                  <i class="fa-solid fa-chevron-right mt-1 text-[9px] text-gray-300 opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              )}
            </For>
          </Show>
        </Accordion>

        <Accordion icon="fa-solid fa-code-commit" title={t("commits").commits} count={commitsCount()} open={showCommits()} toggle={() => setShowCommits(!showCommits())}>
          <Show when={!commitsDetails.loading} fallback={<Spinner />}>
            <For each={commitsDetails()} fallback={<div class="p-3 text-center text-[11px] italic text-gray-400">{t("board").no_commits}</div>}>
              {(commit: any) => (
                <button
                  type="button"
                  onClick={() => props.openCommit(commit.id)}
                  class="group flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-800"
                >
                  <span class="mt-px shrink-0 rounded bg-blue-50 px-1.5 py-px font-mono text-[10px] font-bold text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                    {String(commit.id).substring(0, 7)}
                  </span>
                  <div class="min-w-0 flex-1 line-clamp-2 text-xs text-gray-700 dark:text-gray-300">
                    <CommitMessage message={commit.message || ""} canClickOnCard={false} />
                  </div>
                </button>
              )}
            </For>
          </Show>
        </Accordion>
      </aside>
    </div>
  );
}
