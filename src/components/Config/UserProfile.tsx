import { createSignal, createResource, Show, For, createMemo } from "solid-js";
import { getGravatarProfile, getGravatarUrl } from "../../services/gravatarService";
import Dialog from "../ui/Dialog";
import { getCommitDetails, getUserCommits } from "../../services/gitService";
import ContributionGraph from "../Dashboard/ContributionGraph";
import ActivityChart from "../Dashboard/ActivityChart";
import HourlyActivityChart from "../Dashboard/HourlyActivityChart";
import CommitMessage from "../ui/CommitMessage";
import { openBrowser } from "../../services/openService";
import CommitTypeDistribution from "../Dashboard/CommitDistributionBar";
import CommitsModalList from "../commits/CommitsModalList";
import HotspotsTable from "../Dashboard/HotspotsTable";
import { useApp } from "../../context/AppContext";
import { formatShortDate } from "../../utils/date";
import { CommitDetailsModal } from "../commits/CommitDetailsModal";
import { Repo } from "../../models/Repo.model";
import ProjectCommitsDonut from "../Dashboard/ProjectCommitsDonut";

/** Um projeto incluído no perfil agregado (dashboard multi-projeto). */
export type UserProfileSource = {
  repo: Repo;
  branch: string;
  color?: string;
};

interface UserProfileDialogProps {
  email: string;
  fallbackName: string;
  repo: Repo;
  branch: string;
  open: boolean;
  onClose: () => void;
  /**
   * Opcional: vários projetos para ver o perfil "tudo junto". Com mais de um,
   * os commits de todos são somados e cada commit é marcado com o projeto.
   */
  sources?: UserProfileSource[];
}

export function UserProfileDialog(props: UserProfileDialogProps) {
  const [profile] = createResource(() => props.email, getGravatarProfile);
  const [showCommits, setShowCommits] = createSignal(false);
  const [selectedCommits, setSelectedCommits] = createSignal<any[]>([]);
  const [showModalCommitDetails, setModalCommitDetails] = createSignal(false);
  const [selectedCommit, setSelectedCommit] = createSignal<any>(null);
  const { t, locale } = useApp();
  
  const sources = createMemo<UserProfileSource[]>(() =>
    props.sources?.length ? props.sources : [{ repo: props.repo, branch: props.branch }]
  );
  /** true quando o perfil mostra vários projetos juntos. */
  const isAggregate = () => sources().length > 1;

  const [userCommits] = createResource(
    () => ({
      email: props.email,
      sources: sources().map(source => ({ path: source.repo.path, name: source.repo.name, branch: source.branch, color: source.color })),
    }),
    async (params) => {
      if (!params.email) return [];
      const valid = params.sources.filter(source => source.path);
      if (valid.length === 1) {
        return await getUserCommits(valid[0].path, valid[0].branch, params.email);
      }
      const perProject = await Promise.all(valid.map(async source => {
        const commits = await getUserCommits(source.path, source.branch, params.email).catch(() => []);
        return (commits as any[]).map(commit => ({
          ...commit,
          _projectPath: source.path,
          _projectName: source.name,
          _projectColor: source.color,
        }));
      }));
      return perProject.flat().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }
  );

  /** Commits agrupados por projeto (para o donut do modo agregado). */
  const commitsByProject = createMemo(() => {
    const commits = userCommits() || [];
    return sources().map((source, index) => ({
      path: source.repo.path,
      name: source.repo.name,
      color: source.color ?? ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4"][index % 6],
      commits: commits.filter((commit: any) => commit._projectPath === source.repo.path),
    }));
  });

  /** Repositório do commit aberto nos detalhes (no modo agregado varia por commit). */
  const [detailsSource, setDetailsSource] = createSignal<UserProfileSource | null>(null);
  const sourceFor = (projectPath?: string) =>
    sources().find(source => source.repo.path === projectPath) ?? detailsSource() ?? sources()[0];

  const openModalWithCommits = (commitsToShow: any[]) => {
    setSelectedCommits(commitsToShow);
    setShowCommits(true);
  }

  async function selectCommit(hash: string, projectPath?: string) {
    const source = sourceFor(projectPath);
    setDetailsSource(source);
    const details = await getCommitDetails(source.repo.path, hash);
    setSelectedCommit({ ...details, _ts: Date.now() });
    setModalCommitDetails(true);
  }

  // Memo para pegar apenas os 5 últimos commits
  const recentCommits = createMemo(() => (userCommits() || []).slice(0, 5));

  const getAccountIcon = (shortname: string) => {
    switch (shortname) {
      case 'github': return 'fab fa-github';
      case 'twitter': return 'fab fa-twitter text-blue-400 hover:text-blue-500';
      case 'linkedin': return 'fab fa-linkedin text-blue-600 hover:text-blue-700';
      case 'pinterest': return 'fab fa-pinterest text-red-600 hover:text-red-700';
      case 'youtube': return 'fab fa-youtube text-red-600 hover:text-red-700';
      case 'instagram': return 'fab fa-instagram text-pink-500 hover:text-pink-600';
      case 'facebook': return 'fab fa-facebook text-blue-600 hover:text-blue-700';
      default: return 'fa fa-globe';
    }
  };

  return (
      <div class="flex flex-col gap-6 overflow-y-auto max-h-[85vh] custom-scrollbar p-2">
        
        {/* CABEÇALHO */}
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="container-branch-list flex flex-col md:flex-row items-center gap-4 col-span-8">
            <img
              src={getGravatarUrl(props.email, 120)}
              alt={props.fallbackName}
              class="w-28 h-28 rounded-full shadow-md border-4 ml-2 border-blue-500/20 dark:border-blue-400/20"
            />
            <div class="flex-1 text-center md:text-left">
              <h3 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
                {profile()?.displayName || props.fallbackName}
              </h3>
              <p class="text-gray-500 dark:text-gray-400 text-sm font-mono">{props.email}</p>
              <Show when={profile()?.aboutMe}>
                <p class="text-sm text-gray-600 dark:text-gray-200">
                  {profile()?.aboutMe}
                </p>
              </Show>
              <div class="mt-2 flex flex-wrap justify-center md:justify-start gap-4 items-center">
                <Show when={profile()?.currentLocation}>
                  <span class="text-sm text-gray-600 dark:text-gray-400 flex items-center gap-1">
                    <i class="fa fa-map-marker-alt text-red-500"></i>
                    {profile()?.currentLocation}
                  </span>
                </Show>
                <div class="flex gap-3 border-l dark:border-gray-700 pl-4">
                  <For each={profile()?.accounts}>
                    {(account) => (
                      <div onClick={() => openBrowser(account.url)} class="text-gray-400 hover:text-blue-500 transition-colors cursor-pointer text-lg">
                        <i class={getAccountIcon(account.shortname)}></i>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </div>

          <div class="container-branch-list p-4 flex-1 col-span-4">
            <h4 class="text-[10px] font-bold text-gray-900 dark:text-gray-100 uppercase mb-3 tracking-widest text-center">{t('dashboard').sumary}</h4>
            <div class="grid grid-cols-2 gap-2 text-center">
              <div class="p-2 bg-white dark:bg-gray-700 rounded-lg shadow-sm border dark:border-gray-700">
                  <span class="block text-xl font-bold text-blue-500">{userCommits()?.length || 0}</span>
                  <span class="text-[10px] text-gray-900 dark:text-gray-100 uppercase">{t('commits').commits}</span>
              </div>
              <div class="p-2 bg-white dark:bg-gray-700 rounded-lg shadow-sm border dark:border-gray-700">
                  <span class="block text-xl font-bold text-green-500">
                      {new Set(userCommits()?.map(c => new Date(c.date).toISOString().split('T')[0])).size}
                  </span>
                  <span class="text-[10px] text-gray-900 dark:text-gray-100 uppercase">{t('dashboard').days_active}</span>
              </div>
            </div>
          </div>
        </div>

        {/* GRÁFICOS */}
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="lg:col-span-8 space-y-4">
            <div class="container-branch-list h-64 overflow-hidden">
               <ContributionGraph commits={userCommits() || []} openCommits={openModalWithCommits} />
            </div>
            <div class="container-branch-list p-1 h-64">
               <ActivityChart commits={userCommits() || []} openCommits={openModalWithCommits} />
            </div>
          </div>

          <div class="lg:col-span-4 space-y-4 flex flex-col">
            <div class="container-branch-list p-1 h-64">
                <HourlyActivityChart commits={userCommits() || []} />
            </div>
            <div class="container-branch-list p-1 h-64">
                {/* Hotspots são por repositório; no modo agregado mostra a divisão por projeto */}
                <Show when={isAggregate()} fallback={
                  <HotspotsTable path={props.repo.path} repo={props.repo} branch={props.branch} email={props.email} selectCommit={(hash: string) => selectCommit(hash, props.repo.path)} />
                }>
                  <ProjectCommitsDonut projects={commitsByProject()} openCommits={openModalWithCommits} />
                </Show>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* TABELA DE ÚLTIMOS COMMITS */}
          <div class="lg:col-span-8 container-branch-list p-4">
            <h4 class="text-[10px] font-bold text-gray-900 dark:text-gray-100 uppercase mb-1 tracking-widest flex items-center gap-2">
              <i class="fa-solid fa-clock-rotate-left text-blue-500"></i>
              {t('dashboard').recent_activity}
            </h4>
            <div class="overflow-x-auto rounded-lg border border-gray-300 dark:border-gray-700">
              <table class="table-striped">
                <thead>
                  <tr class="text-[10px] uppercase text-gray-500">
                    <th class="p-2 w-[100px]">{t('commits').hash}</th>
                    <th class="p-2">{t('commits').message}</th>
                    <Show when={isAggregate()}>
                      <th class="p-2">{t('multi_dashboard').project}</th>
                    </Show>
                    <th class="p-2 text-right">{t('commits').date}</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={recentCommits()} fallback={
                    <tr>
                      <td colspan={isAggregate() ? 4 : 3} class="p-8 text-center text-xs text-gray-500 italic">Buscando histórico...</td>
                    </tr>
                  }>
                    {(commit) => (
                      <tr class="group" onClick={() => selectCommit(commit.hash, commit._projectPath)}>
                        <td class="p-2 font-mono text-[10px] text-blue-400 opacity-70 group-hover:opacity-100">
                          {commit.hash.substring(0, 7)}
                        </td>
                        <td class="p-2 text-xs text-gray-900 dark:text-gray-100 truncate max-w-[400px]">
                          <CommitMessage message={commit.message} />
                        </td>
                        <Show when={isAggregate()}>
                          <td class="p-2 text-[10px] whitespace-nowrap">
                            <span class="inline-flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                              <span class="h-2 w-2 rounded-full" style={{ background: commit._projectColor || "#9ca3af" }}></span>
                              {commit._projectName}
                            </span>
                          </td>
                        </Show>
                        <td class="p-2 text-[10px] text-gray-900 dark:text-gray-100 text-right whitespace-nowrap italic">
                          {formatShortDate(commit.date, locale())}
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </div>
          
          <div class="lg:col-span-4 container-branch-list p-1 flex-1">
              <CommitTypeDistribution commits={userCommits() || []} />
          </div>
        </div>

        <Show when={showCommits()}>
          <Dialog 
            open={showCommits()} 
            onClose={() => setShowCommits(false)} 
            title={t('file').changes_history}
            icon="fa-solid fa-clock-rotate-left"
            iconColor="text-blue-600 dark:text-blue-300"
            width="550px" bodyClass="p-0"
          >
            <CommitsModalList
              commits={selectedCommits()}
              onSelectCommit={(commit: any) => void selectCommit(commit.hash, commit._projectPath)}
            />
          </Dialog>
        </Show>

        <Show when={showModalCommitDetails()}>
          <Dialog open={showModalCommitDetails()}
                  title={t('commits').details}
                  icon="fa-solid fa-code-commit"
                  iconColor="text-purple-600 dark:text-purple-300"
                  onClose={() => setModalCommitDetails(false)}
                  bodyClass="p-0"
                  width={'calc(100vw - 40px)'}
                  height={'calc(100vh - 100px)'}>
            <CommitDetailsModal
              commit={selectedCommit()}
              repo={(detailsSource() ?? sources()[0]).repo}
              branch={(detailsSource() ?? sources()[0]).branch}
              openParent={false}
              openProfile={false}
              selectCommit={(hash: string) => selectCommit(hash, detailsSource()?.repo.path)}
            />
          </Dialog>
        </Show>
      </div>
  );
}