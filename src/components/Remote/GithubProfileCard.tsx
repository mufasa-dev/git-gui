import { createResource, Show, For, createSignal, createMemo } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { Portal } from "solid-js/web";
import { githubService, type GithubPinnedRepo } from "../../services/github";
import { useRepoContext } from "../../context/RepoContext";
import MarkdownViewer from "../ui/MarkdownViewer";
import UserConnectionsModal from "./UserConnectionsModal";
import ContributionGraph from "./GithubContributionGraph";
import { useApp } from "../../context/AppContext";
import ContextMenu, { type ContextMenuItem } from "../ui/ContextMenu";
import CloneRepositoryModal from "../repo/CloneRepositoryModal";
import { useLoading } from "../ui/LoadingContext";
import { notify } from "../../utils/notifications";
import { cloneWithProviderAuth } from "../../services/cloneService";

type ContributionDay = { date: string; contributionCount: number };
type ContributionCalendar = {
  totalContributions: number;
  weeks: { contributionDays: ContributionDay[] }[];
};

const DATE_LOCALES: Record<string, string> = { pt: "pt-BR", en: "en-US", it: "it-IT", jp: "ja-JP" };

function contributionLevel(count: number) {
  if (count === 0) return 0;
  if (count <= 3) return 1;
  if (count <= 6) return 2;
  if (count <= 9) return 3;
  return 4;
}

function contributionStats(calendar?: ContributionCalendar | null) {
  const days = (calendar?.weeks ?? []).flatMap((week) => week.contributionDays);
  if (days.length === 0) return null;

  let longest = 0;
  let run = 0;
  let best: ContributionDay = days[0];
  for (const day of days) {
    run = day.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
    if (day.contributionCount > best.contributionCount) best = day;
  }

  // O dia de hoje ainda pode não ter contribuições: a sequência só é
  // interrompida a partir de ontem.
  let current = 0;
  let index = days.length - 1;
  if (days[index]?.contributionCount === 0) index--;
  while (index >= 0 && days[index].contributionCount > 0) {
    current++;
    index--;
  }

  return { current, longest, best };
}

function openExternal(url: string) {
  void invoke("open_browser", { url }).catch((error) => console.error("Não foi possível abrir o link:", error));
}

function emojiText(html?: string | null) {
  if (!html) return "";
  return new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";
}

/** Faixa do topo: as contribuições do último ano em blocos grandes. */
function ContributionField(props: { calendar?: ContributionCalendar | null }) {
  const weeks = () => props.calendar?.weeks ?? [];
  return (
    <div class="contrib-field" aria-hidden="true">
      <div class="contrib-field-grid" style={{ "grid-template-columns": `repeat(${Math.max(weeks().length, 1)}, minmax(0, 1fr))` }}>
        <For each={weeks()}>
          {(week, column) => (
            <div class="contrib-field-week" style={{ "--column": column() }}>
              <For each={week.contributionDays}>
                {(day) => <span data-level={contributionLevel(day.contributionCount)} />}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

type RepoMenuState = { repo: GithubPinnedRepo; x: number; y: number };

function PinnedRepoCard(props: {
  repo: GithubPinnedRepo;
  onOpenMenu: (repo: GithubPinnedRepo, x: number, y: number) => void;
}) {
  const { t } = useApp();

  const openMenuFromButton = (e: MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    props.onOpenMenu(props.repo, rect.right, rect.bottom + 4);
  };

  return (
    <div class="group relative">
      <button
        type="button"
        onClick={() => openExternal(props.repo.url)}
        onContextMenu={(e) => {
          e.preventDefault();
          props.onOpenMenu(props.repo, e.clientX, e.clientY);
        }}
        class="w-full text-left rounded-xl border border-gray-200 dark:border-gray-700/70 p-3 pr-9 hover:border-blue-500/60 hover:bg-blue-500/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 transition-colors"
      >
        <div class="flex items-center gap-2 min-w-0">
          <i class="fa-solid fa-book-bookmark text-gray-400 text-xs"></i>
          <span class="font-semibold text-sm text-blue-600 dark:text-blue-400 truncate group-hover:underline">{props.repo.name}</span>
        </div>
        <Show when={props.repo.description}>
          <p class="mt-1.5 text-xs text-gray-600 dark:text-gray-400 leading-relaxed line-clamp-2">{props.repo.description}</p>
        </Show>
        <div class="mt-2 flex items-center gap-4 text-[11px] text-gray-500">
          <Show when={props.repo.primaryLanguage}>
            {(language) => (
              <span class="flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-full" style={{ "background-color": language().color || "#8b949e" }} />
                {language().name}
              </span>
            )}
          </Show>
          <Show when={props.repo.stargazerCount > 0}>
            <span class="flex items-center gap-1"><i class="fa-regular fa-star"></i>{props.repo.stargazerCount}</span>
          </Show>
          <Show when={props.repo.forkCount > 0}>
            <span class="flex items-center gap-1"><i class="fa-solid fa-code-fork"></i>{props.repo.forkCount}</span>
          </Show>
        </div>
      </button>

      {/* Botão "⋯": mesmo menu do clique direito, para quem não usa o botão direito. */}
      <button
        type="button"
        onClick={openMenuFromButton}
        title={t('github_profile').more_options}
        aria-label={t('github_profile').more_options}
        class="absolute top-2 right-2 w-6 h-6 rounded-md flex items-center justify-center text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
      >
        <i class="fa-solid fa-ellipsis text-xs"></i>
      </button>
    </div>
  );
}

export default function GithubProfileCard() {
  const { user, mutateUser, openRepo } = useRepoContext();
  const [modalType, setModalType] = createSignal<"followers" | "following" | null>(null);
  const { t, locale } = useApp();
  const { showLoading, hideLoading } = useLoading();

  // Menu de contexto dos repositórios fixados + modal de clone.
  const [repoMenu, setRepoMenu] = createSignal<RepoMenuState | null>(null);
  const [cloneUrl, setCloneUrl] = createSignal<string | null>(null);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(t('github_profile').copied, text);
    } catch {
      notify.error(t('github_profile').copy_failed, text);
    }
  };

  const handleClone = async (url: string, targetPath: string) => {
    showLoading(t('loading').cloning);
    try {
      await cloneWithProviderAuth(url, targetPath);
      setCloneUrl(null);
      await openRepo(targetPath);
    } catch (err) {
      notify.error(t('error').clone, String(err));
    } finally {
      hideLoading();
    }
  };

  const repoMenuItems = (repo: GithubPinnedRepo): ContextMenuItem[] => {
    const gitUrl = `${repo.url.replace(/\/+$/, "")}.git`;
    return [
      { label: t('github_profile').open_in_browser, icon: "fa-solid fa-arrow-up-right-from-square", action: () => openExternal(repo.url) },
      { label: t('github_profile').clone, icon: "fa-solid fa-download", hr: true, action: () => setCloneUrl(gitUrl) },
      { label: t('github_profile').copy_link, icon: "fa-solid fa-link", action: () => void copyText(repo.url) },
      { label: t('github_profile').copy_clone_url, icon: "fa-solid fa-code-branch", action: () => void copyText(gitUrl) },
      { label: t('github_profile').copy_clone_command, icon: "fa-solid fa-terminal", action: () => void copyText(`git clone ${gitUrl}`) },
      { label: t('github_profile').copy_full_name, icon: "fa-regular fa-copy", hr: true, action: () => void copyText(repo.nameWithOwner) },
      { label: t('github_profile').view_issues, icon: "fa-regular fa-circle-dot", action: () => openExternal(`${repo.url}/issues`) },
      { label: t('github_profile').view_pull_requests, icon: "fa-solid fa-code-pull-request", action: () => openExternal(`${repo.url}/pulls`) },
      { label: t('github_profile').view_actions, icon: "fa-regular fa-circle-play", action: () => openExternal(`${repo.url}/actions`) },
      { label: t('github_profile').view_releases, icon: "fa-solid fa-tag", action: () => openExternal(`${repo.url}/releases`) },
    ];
  };

  const [profile, { refetch }] = createResource(
    () => user()?.login,
    async (login) => await githubService.getFullUserData(login)
  );

  const login = () => profile()?.login || user()?.login || "";
  const stats = createMemo(() => contributionStats(profile()?.calendar));
  const dateLocale = () => DATE_LOCALES[locale()] ?? "pt-BR";
  const formatDate = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString(dateLocale(), options);
  const formatNumber = (value: number) => value.toLocaleString(dateLocale());
  const statusEmoji = () => emojiText(profile()?.status?.emojiHTML);

  const handleLogout = async () => {
    await githubService.logout();
    mutateUser(null);
  };

  const websiteHref = () => {
    const site = profile()?.websiteUrl;
    if (!site) return null;
    return /^https?:\/\//i.test(site) ? site : `https://${site}`;
  };

  return (
    <div class="h-full w-full overflow-y-auto bg-gray-100 dark:bg-gray-900 p-2">
      <Show
        when={!profile.loading}
        fallback={
          <div class="flex h-full items-center justify-center text-gray-400">
            <i class="fa-solid fa-circle-notch animate-spin text-blue-500 text-2xl"></i>
          </div>
        }
      >
        <Show
          when={profile()}
          fallback={
            <div class="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p class="text-sm text-gray-500 dark:text-gray-400">{t('github_profile').load_error}</p>
              <div class="flex gap-2">
                <button onClick={() => refetch()} class="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold">
                  {t('github_profile').retry}
                </button>
                <button onClick={handleLogout} class="px-4 py-2 rounded-lg text-sm text-red-500 hover:bg-red-500/10">
                  {t('auth').disconnect}
                </button>
              </div>
            </div>
          }
        >
          {(data) => (
            <div class="mx-auto max-w-[1400px] flex flex-col gap-2">
              {/* Cabeçalho */}
              <section class="relative overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-700/70 bg-white dark:bg-gray-800">
                <ContributionField calendar={data().calendar} />

                <div class="relative px-6 pb-6 -mt-16 flex flex-col md:flex-row md:items-end gap-5">
                  <img
                    src={data().avatar_url || user()?.avatar_url}
                    alt=""
                    class="w-28 h-28 md:w-32 md:h-32 rounded-full object-cover bg-gray-700 ring-4 ring-white dark:ring-gray-800 shadow-lg shrink-0"
                  />

                  <div class="flex-1 min-w-0">
                    <h1 class="text-2xl md:text-3xl font-bold tracking-tight text-gray-900 dark:text-white truncate">
                      {data().name || login()}
                    </h1>
                    <div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500 dark:text-gray-400">
                      <span>@{login()}</span>
                      <Show when={data().status?.message || statusEmoji()}>
                        <span class="inline-flex items-center gap-1.5 rounded-full border border-gray-200 dark:border-gray-700 px-2.5 py-0.5 text-xs">
                          <Show when={statusEmoji()}><span>{statusEmoji()}</span></Show>
                          <Show when={data().status?.message}><span class="truncate max-w-[22rem]">{data().status?.message}</span></Show>
                        </span>
                      </Show>
                    </div>
                  </div>

                  <div class="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => openExternal(data().url || `https://github.com/${login()}`)}
                      class="inline-flex items-center gap-2 rounded-lg bg-gray-900 dark:bg-white px-4 py-2 text-sm font-semibold text-white dark:text-gray-900 hover:opacity-90 transition-opacity"
                    >
                      <i class="fa-brands fa-github"></i>
                      {t('github_profile').open_on_github}
                    </button>
                    <button
                      onClick={handleLogout}
                      title={t('auth').disconnect}
                      class="inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 text-sm text-gray-600 dark:text-gray-300 hover:text-red-500 hover:border-red-500/50 hover:bg-red-500/5 transition-colors"
                    >
                      <i class="fa-solid fa-right-from-bracket"></i>
                      <span class="hidden lg:inline">{t('auth').disconnect}</span>
                    </button>
                  </div>
                </div>

                <div class="px-6 pb-6 flex flex-col gap-4">
                  <Show when={data().bio}>
                    <p class="max-w-3xl text-[15px] leading-relaxed text-gray-700 dark:text-gray-300">{data().bio}</p>
                  </Show>

                  <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-600 dark:text-gray-400">
                    <button onClick={() => setModalType("followers")} class="hover:text-blue-500 transition-colors">
                      <strong class="text-gray-900 dark:text-white">{formatNumber(data().followers)}</strong> {t('auth').followers.toLowerCase()}
                    </button>
                    <button onClick={() => setModalType("following")} class="hover:text-blue-500 transition-colors">
                      <strong class="text-gray-900 dark:text-white">{formatNumber(data().following)}</strong> {t('auth').following.toLowerCase()}
                    </button>
                    <span>
                      <strong class="text-gray-900 dark:text-white">{formatNumber(data().publicRepos)}</strong> {t('github_profile').public_repos}
                    </span>

                    <span class="hidden md:block w-px h-4 bg-gray-300 dark:bg-gray-700" />

                    <Show when={data().location}>
                      <span class="flex items-center gap-1.5"><i class="fa-solid fa-location-dot text-gray-400"></i>{data().location}</span>
                    </Show>
                    <Show when={data().company}>
                      <span class="flex items-center gap-1.5"><i class="fa-solid fa-building text-gray-400"></i>{data().company}</span>
                    </Show>
                    <Show when={websiteHref()}>
                      {(href) => (
                        <button onClick={() => openExternal(href())} class="flex items-center gap-1.5 hover:text-blue-500 transition-colors">
                          <i class="fa-solid fa-link text-gray-400"></i>{data().websiteUrl?.replace(/^https?:\/\//i, "")}
                        </button>
                      )}
                    </Show>
                    <Show when={data().twitterUsername}>
                      <button onClick={() => openExternal(`https://x.com/${data().twitterUsername}`)} class="flex items-center gap-1.5 hover:text-blue-500 transition-colors">
                        <i class="fa-brands fa-x-twitter text-gray-400"></i>@{data().twitterUsername}
                      </button>
                    </Show>
                    <Show when={data().createdAt}>
                      <span class="flex items-center gap-1.5">
                        <i class="fa-regular fa-calendar text-gray-400"></i>
                        {t('github_profile').joined} {formatDate(data().createdAt, { month: "long", year: "numeric" })}
                      </span>
                    </Show>
                  </div>
                </div>
              </section>

              <div class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-2 items-start">
                {/* README */}
                <section class="min-w-0 rounded-2xl border border-gray-200 dark:border-gray-700/70 bg-white dark:bg-gray-800 select-text">
                  <header class="flex items-center gap-2 px-6 py-3 border-b border-gray-200 dark:border-gray-700/70 text-sm text-gray-500 dark:text-gray-400">
                    <i class="fa-regular fa-file-lines"></i>
                    <span>{login()} / README.md</span>
                  </header>
                  <div class="px-6 py-5">
                    <Show
                      when={data().readme}
                      fallback={
                        <div class="py-12 text-center flex flex-col items-center gap-3">
                          <p class="text-sm text-gray-600 dark:text-gray-300">{t('github_profile').readme_empty}</p>
                          <p class="max-w-md text-xs text-gray-500">{t('github_profile').readme_empty_hint}</p>
                          <button
                            onClick={() => openExternal(`https://github.com/new?name=${encodeURIComponent(login())}`)}
                            class="mt-1 px-4 py-2 rounded-lg border border-blue-500 text-blue-500 hover:bg-blue-500/10 text-sm font-semibold"
                          >
                            {t('github_profile').create_readme}
                          </button>
                        </div>
                      }
                    >
                      <MarkdownViewer content={data().readme || ""} repo={{ owner: login(), repo: login() }} />
                    </Show>
                  </div>
                </section>

                {/* Lateral */}
                <aside class="flex flex-col gap-2">
                  <Show when={stats()}>
                    {(s) => (
                      <section class="rounded-2xl border border-gray-200 dark:border-gray-700/70 bg-white dark:bg-gray-800 p-5">
                        <h2 class="text-sm font-semibold text-gray-900 dark:text-white">{t('github_profile').activity}</h2>
                        <dl class="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
                          <div class="col-span-2">
                            <dt class="text-xs text-gray-500">{t('github_profile').contributions_year}</dt>
                            <dd class="text-3xl font-bold tracking-tight text-gray-900 dark:text-white tabular-nums">
                              {formatNumber(data().calendar?.totalContributions ?? 0)}
                            </dd>
                          </div>
                          <div>
                            <dt class="text-xs text-gray-500">{t('github_profile').current_streak}</dt>
                            <dd class="text-lg font-semibold text-gray-900 dark:text-white tabular-nums">
                              {s().current} <span class="text-xs font-normal text-gray-500">{s().current === 1 ? t('github_profile').day : t('github_profile').days}</span>
                            </dd>
                          </div>
                          <div>
                            <dt class="text-xs text-gray-500">{t('github_profile').longest_streak}</dt>
                            <dd class="text-lg font-semibold text-gray-900 dark:text-white tabular-nums">
                              {s().longest} <span class="text-xs font-normal text-gray-500">{s().longest === 1 ? t('github_profile').day : t('github_profile').days}</span>
                            </dd>
                          </div>
                          <Show when={s().best.contributionCount > 0}>
                            <div class="col-span-2">
                              <dt class="text-xs text-gray-500">{t('github_profile').best_day}</dt>
                              <dd class="text-sm text-gray-700 dark:text-gray-300">
                                <span class="font-semibold text-gray-900 dark:text-white tabular-nums">{s().best.contributionCount}</span>
                                {" "}{t('github_profile').contributions_on}{" "}
                                {formatDate(s().best.date, { day: "numeric", month: "long", year: "numeric" })}
                              </dd>
                            </div>
                          </Show>
                        </dl>
                      </section>
                    )}
                  </Show>

                  <Show when={(data().pinned?.length ?? 0) > 0}>
                    <section class="rounded-2xl border border-gray-200 dark:border-gray-700/70 bg-white dark:bg-gray-800 p-5">
                      <h2 class="text-sm font-semibold text-gray-900 dark:text-white mb-3">{t('github_profile').pinned}</h2>
                      <div class="flex flex-col gap-2">
                        <For each={data().pinned}>
                          {(repo) => (
                            <PinnedRepoCard repo={repo} onOpenMenu={(r, x, y) => setRepoMenu({ repo: r, x, y })} />
                          )}
                        </For>
                      </div>
                    </section>
                  </Show>

                  <Show when={(data().orgs?.length ?? 0) > 0}>
                    <section class="rounded-2xl border border-gray-200 dark:border-gray-700/70 bg-white dark:bg-gray-800 p-5">
                      <h2 class="text-sm font-semibold text-gray-900 dark:text-white mb-3">{t('github_profile').organizations}</h2>
                      <div class="flex flex-wrap gap-2">
                        <For each={data().orgs}>
                          {(org: any) => (
                            <button
                              onClick={() => openExternal(`https://github.com/${org.login}`)}
                              title={org.login}
                              class="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
                            >
                              <img src={org.avatar_url} alt={org.login} class="w-9 h-9 rounded-lg border border-gray-200 dark:border-gray-700 hover:border-blue-500 transition-colors" />
                            </button>
                          )}
                        </For>
                      </div>
                    </section>
                  </Show>
                </aside>
              </div>

              <Show when={data().calendar}>
                <ContributionGraph calendar={data().calendar} />
              </Show>
            </div>
          )}
        </Show>
      </Show>

      <Show when={repoMenu()}>
        {(menu) => (
          <>
            {/* Camada invisível: fecha o menu ao clicar fora dele. */}
            <Portal>
              <div
                class="fixed inset-0 z-[89]"
                onClick={() => setRepoMenu(null)}
                onContextMenu={(e) => { e.preventDefault(); setRepoMenu(null); }}
              />
            </Portal>
            <ContextMenu
              name={menu().repo.nameWithOwner}
              items={repoMenuItems(menu().repo)}
              position={{ x: menu().x, y: menu().y }}
              onClose={() => setRepoMenu(null)}
            />
          </>
        )}
      </Show>

      <CloneRepositoryModal
        isOpen={cloneUrl() !== null}
        initialUrl={cloneUrl() ?? ""}
        onClose={() => setCloneUrl(null)}
        onClone={handleClone}
      />

      <UserConnectionsModal
        isOpen={modalType() !== null}
        onClose={() => setModalType(null)}
        username={login()}
        type={modalType() as any}
      />
    </div>
  );
}
