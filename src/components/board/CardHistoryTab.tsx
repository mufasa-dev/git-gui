import { createEffect, createResource, createSignal, Show, For, Switch, Match } from "solid-js";
import { azureService } from "../../services/azure";
import MarkdownViewer from "../ui/MarkdownViewer";
import TaskRow from "./RelatedItemRow";
import { useApp } from "../../context/AppContext";
import { GitProvider } from "../../utils/gitProvider";
import { githubService } from "../../services/github";
import AuthenticatedAvatar from "../PullRequest/AuthenticatedAvatar";
import { formatRelativeDate } from "../../utils/date";

type CardHistoryTabProps = {
  cardId: string | number;
  organization: string;
  repoPath: string;
  repoName: string;
  provider: GitProvider;
  onNavigateTask: (id: string | number) => void;
  openCommit: (hash: string) => void;
};

/** Ícone e cor de cada tipo de alteração, usados na lista e no detalhe. */
const CHANGE_STYLE: Record<string, { icon: string; color: string }> = {
  comment: { icon: "fa-regular fa-comment-dots", color: "text-blue-500 bg-blue-500/10" },
  link: { icon: "fa-solid fa-link", color: "text-sky-500 bg-sky-500/10" },
  tags: { icon: "fa-solid fa-tags", color: "text-amber-500 bg-amber-500/10" },
  state: { icon: "fa-solid fa-circle-half-stroke", color: "text-emerald-500 bg-emerald-500/10" },
  assignee: { icon: "fa-solid fa-user", color: "text-violet-500 bg-violet-500/10" },
  board: { icon: "fa-solid fa-table-columns", color: "text-indigo-500 bg-indigo-500/10" },
  other: { icon: "fa-solid fa-pen", color: "text-gray-500 bg-gray-500/10" },
};

function changeKind(type: string = ""): keyof typeof CHANGE_STYLE {
  if (type === "comment") return "comment";
  if (type.includes("link")) return "link";
  if (type.includes("tags")) return "tags";
  if (type.includes("state")) return "state";
  if (type.includes("assignee")) return "assignee";
  if (type.includes("board")) return "board";
  return "other";
}

export default function CardHistoryTab(props: CardHistoryTabProps) {
  const { t, locale } = useApp();

  const [historyData, { refetch }] = createResource(
    () => props.cardId,
    async (id) => {
      if (props.provider == "azure") {
        return await azureService.getWorkItemHistory(props.organization, props.repoName, Number(id));
      } else if (props.provider == "github") {
        return await githubService.getIssueHistory(props.organization, props.repoName, Number(id));
      }
      return [];
    }
  );

  const [selectedAudit, setSelectedAudit] = createSignal<any>(null);
  createEffect(() => {
    const list = historyData.loading || historyData.error ? undefined : historyData();
    setSelectedAudit(list?.[0] || null);
  });

  const describe = (audit: any) => {
    const subKey = String(audit.translation?.key || "").replace("board.", "");
    const boardObj = t("board") as Record<string, string>;
    let text = (boardObj[subKey] || boardObj["changed_to"]) as string;
    if (audit.translation?.params) {
      Object.entries(audit.translation.params).forEach(([paramKey, paramValue]) => {
        text = text.replace(`{{${paramKey}}}`, paramValue as string);
      });
    }
    return text;
  };

  const kinds = (audit: any) => {
    const set = new Set<string>();
    for (const c of audit.changes || []) set.add(changeKind(c.type));
    return [...set];
  };
  const mainKind = (audit: any) => kinds(audit)[0] || "other";

  const fieldLabel = (field: string) => {
    const map: Record<string, string> = {
      Links: t("board").links,
      Tasks_Links: t("board").linked_items,
      Comment: t("board").comment,
      Tags: t("board").tags,
      Board_Column: t("board").board_column,
      Assigned_To: t("pr").assignees,
      Priority: t("board").priority,
      Effort: t("board").effort,
      State: t("board").state,
    };
    return map[field] || field;
  };

  const UserAvatar = (p: { audit: any; size: string }) => (
    <Show when={p.audit.avatar} fallback={
      <span class={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-500 text-[11px] font-bold uppercase text-white ${p.size}`}>
        {String(p.audit.user || "?").charAt(0)}
      </span>
    }>
      <AuthenticatedAvatar src={p.audit.avatar} alt={p.audit.user} email={p.audit.userEmail || ""} fallbackName={p.audit.user} class={`shrink-0 rounded-full ${p.size}`} />
    </Show>
  );

  return (
    <div class="flex h-full flex-col overflow-hidden pt-5">
      <Switch>
        <Match when={historyData.loading}>
          <div class="grid h-full grid-cols-1 gap-4 lg:grid-cols-5">
            <div class="flex flex-col gap-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700 lg:col-span-3">
              <For each={[0, 1, 2, 3, 4, 5]}>
                {() => (
                  <div class="flex animate-pulse items-center gap-3 p-2">
                    <div class="h-8 w-8 rounded-full bg-gray-200 dark:bg-gray-700" />
                    <div class="flex-1 space-y-1.5">
                      <div class="h-3 w-1/2 rounded bg-gray-200 dark:bg-gray-700" />
                      <div class="h-2.5 w-1/4 rounded bg-gray-200 dark:bg-gray-700" />
                    </div>
                  </div>
                )}
              </For>
            </div>
            <div class="hidden items-center justify-center rounded-xl border border-gray-200 text-sm text-gray-400 dark:border-gray-700 lg:col-span-2 lg:flex">
              <span class="flex items-center gap-2"><i class="fa-solid fa-circle-notch animate-spin text-blue-500" />{t("board").loading_history}</span>
            </div>
          </div>
        </Match>

        <Match when={historyData.error}>
          <div class="flex h-full flex-col items-center justify-center gap-3 text-center">
            <i class="fa-solid fa-triangle-exclamation text-2xl text-red-500" />
            <p class="text-sm text-gray-600 dark:text-gray-300">{t("board").load_error}</p>
            <button type="button" onClick={() => void refetch()} class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500">
              <i class="fa-solid fa-rotate-right" />{t("board").retry}
            </button>
          </div>
        </Match>

        <Match when={(historyData() || []).length === 0}>
          <div class="flex h-full flex-col items-center justify-center gap-2 text-sm text-gray-400">
            <i class="fa-solid fa-clock-rotate-left text-2xl opacity-60" />{t("board").no_history}
          </div>
        </Match>

        <Match when={true}>
          <div class="grid h-full grid-cols-1 gap-4 overflow-hidden lg:grid-cols-5">
            {/* Linha do tempo */}
            <div class="overflow-y-auto rounded-xl border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900/40 lg:col-span-3">
              <ol class="relative">
                <For each={historyData()}>
                  {(audit: any, index) => {
                    const style = () => CHANGE_STYLE[mainKind(audit)];
                    const active = () => selectedAudit()?.id === audit.id;
                    return (
                      <li class="relative">
                        <Show when={index() < (historyData()?.length || 0) - 1}>
                          <span class="absolute bottom-0 left-[27px] top-10 w-px bg-gray-200 dark:bg-gray-700" />
                        </Show>
                        <button
                          type="button"
                          onClick={() => setSelectedAudit(audit)}
                          class="relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors"
                          classList={{
                            "bg-blue-50 ring-1 ring-inset ring-blue-200 dark:bg-blue-500/10 dark:ring-blue-500/30": active(),
                            "hover:bg-gray-50 dark:hover:bg-gray-800/60": !active(),
                          }}
                        >
                          <span class="relative">
                            <UserAvatar audit={audit} size="h-8 w-8" />
                            <span class={`absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[8px] ring-2 ring-white dark:bg-gray-800 dark:ring-gray-800`}>
                              <span class={`flex h-full w-full items-center justify-center rounded-full ${style().color}`}><i class={style().icon} /></span>
                            </span>
                          </span>
                          <div class="min-w-0 flex-1">
                            <p class="truncate text-xs text-gray-800 dark:text-gray-200">
                              <span class="font-semibold">{audit.user}</span>{" "}
                              <span class="text-gray-500 dark:text-gray-400">{describe(audit)}</span>
                            </p>
                            <p class="mt-0.5 text-[11px] text-gray-400" title={new Date(audit.date).toLocaleString()}>
                              {formatRelativeDate(audit.date, t, locale())}
                            </p>
                          </div>
                          <div class="flex shrink-0 items-center gap-1">
                            <For each={kinds(audit)}>
                              {(kind) => (
                                <span class={`flex h-5 w-5 items-center justify-center rounded-md text-[9px] ${CHANGE_STYLE[kind].color}`}>
                                  <i class={CHANGE_STYLE[kind].icon} />
                                </span>
                              )}
                            </For>
                          </div>
                        </button>
                      </li>
                    );
                  }}
                </For>
              </ol>
            </div>

            {/* Detalhe da revisão */}
            <div class="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900/40 lg:col-span-2">
              <Show when={selectedAudit()} fallback={
                <div class="flex h-full items-center justify-center text-xs italic text-gray-400">{t("board").select_a_review}</div>
              }>
                {(audit) => (
                  <>
                    <div class="flex items-center gap-3 border-b border-gray-100 bg-gray-50 px-4 py-3 dark:border-gray-700/70 dark:bg-gray-800/60">
                      <UserAvatar audit={audit()} size="h-9 w-9" />
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-sm font-semibold text-gray-800 dark:text-gray-100">{audit().user}</p>
                        <p class="text-[11px] text-gray-400">{new Date(audit().date).toLocaleString()}</p>
                      </div>
                      <Show when={audit().rev != null}>
                        <span class="rounded-md bg-gray-200 px-2 py-0.5 font-mono text-[10px] font-bold text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                          {t("board").review} #{audit().rev}
                        </span>
                      </Show>
                    </div>

                    <div class="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
                      <Show when={audit().changes?.length > 0} fallback={
                        <p class="text-xs italic text-gray-400">{t("board").no_visible_changes}</p>
                      }>
                        <For each={audit().changes}>
                          {(change: any) => {
                            const style = CHANGE_STYLE[changeKind(change.type)];
                            return (
                              <div class="flex gap-3">
                                <span class={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[10px] ${style.color}`}>
                                  <i class={style.icon} />
                                </span>
                                <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                                  <h4 class="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">{fieldLabel(change.field)}</h4>
                                  <Switch fallback={<span class="text-xs text-gray-700 dark:text-gray-300">{typeof change.value === "string" ? change.value : ""}</span>}>
                                    <Match when={change.type === "comment"}>
                                      <div class="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-300">
                                        <MarkdownViewer content={change.value} />
                                      </div>
                                    </Match>
                                    <Match when={change.type === "tags"}>
                                      <div class="flex flex-wrap gap-1">
                                        <For each={String(change.value || "").split(/;\s*/).filter(Boolean)} fallback={
                                          <span class="text-xs italic text-gray-400">{t("board").no_tags}</span>
                                        }>
                                          {(tag) => (
                                            <span class="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-400 dark:ring-amber-500/30">
                                              <i class="fa-solid fa-tag text-[9px] opacity-70" />{tag}
                                            </span>
                                          )}
                                        </For>
                                      </div>
                                    </Match>
                                    <Match when={change.type === "state" || change.type === "board" || change.type === "assignee"}>
                                      <div class="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                                        <span>{t("board").changed_to}</span>
                                        <i class="fa-solid fa-arrow-right text-[10px] text-gray-400" />
                                        <span class="rounded-md border border-gray-200 bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                                          {change.value || "—"}
                                        </span>
                                      </div>
                                    </Match>
                                    <Match when={change.type === "task_link"}>
                                      <TaskRow id={change.value.id} relationType={change.value.type} organization={props.organization} repoPath={props.repoName} provider={props.provider} onNavigate={props.onNavigateTask} />
                                    </Match>
                                    <Match when={change.type === "commit_link"}>
                                      <button
                                        type="button"
                                        onClick={() => props.openCommit(change.value.fullHash)}
                                        class="group flex w-full items-center gap-2.5 rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-left text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-gray-700 dark:bg-gray-800/60 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/10"
                                      >
                                        <span class="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">{change.value.id}</span>
                                        <span class="flex-1 truncate font-medium text-gray-700 dark:text-gray-300">{change.value.title}</span>
                                        <i class="fa-solid fa-chevron-right text-[9px] text-gray-300 group-hover:text-blue-500" />
                                      </button>
                                    </Match>
                                  </Switch>
                                </div>
                              </div>
                            );
                          }}
                        </For>
                      </Show>
                    </div>
                  </>
                )}
              </Show>
            </div>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
