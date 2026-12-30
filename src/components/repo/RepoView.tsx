import { createSignal, createMemo, createEffect, on, Show } from "solid-js";
import { Repo } from "../../models/Repo.model";
import { Branch } from "../../models/Banch.model";
import { Tag } from "../../models/Tag.model";
import BranchList from "../branch/Branchlist";
import { buildTree } from "../ui/TreeView";
import CommitsList from "../commits/CommitsList";
import { LocalChanges } from "./LocalChanges";
import { checkoutBranch, createBranch, getLocalChanges, openPullRequestUrl as openPullRequestRemote, resetHard, stashChanges, stashPop } from "../../services/gitService";
import BranchSwitchModal from "../branch/BranchSwitchModal";
import { notify } from "../../utils/notifications";
import { useLoading } from "../ui/LoadingContext";
import UserConfigModal from "../Config/UserConfig";
import { useApp } from "../../context/AppContext";
import { onUiRequest } from "../../services/commandPalette";
import CreatePRDialog from "../PullRequest/CreatePRDialog";
import { GitProvider } from "../../utils/gitProvider";
import StashList from "./StashList";
import TagList from "./TagList";
import CreateTagModal from "./CreateTagModal";
import { CherryPickModal, CommitActionTarget, RevertCommitModal } from "../commits/CommitActionModals";
import InteractiveRebaseModal from "../commits/InteractiveRebaseModal";
import NewBranchModal from "../branch/NewBranchModal";
import { ensureBranchPublished } from "../branch/PublishBranchModal";

type Props = {
  repo: Repo;
  provider: GitProvider;
  remoteUrl: string;
  isLogged: boolean;
  refreshBranches: (path: string) => Promise<void>;
  goToPage: (page: string) => void;
};
// Guardados fora do componente para sobreviver à troca de aba: ao abrir um
// repositório que ainda está carregando, o RepoView é desmontado e montado de
// novo, e sem isso a tela voltava para "Commits" e a largura para o padrão.
const [viewMode, setViewMode] = createSignal<"commits" | "changes">("commits");
const [sidebarWidth, setSidebarWidth] = createSignal(300);

/** Abre a lista de alterações (usado pela faixa de operação e pela paleta de comandos). */
export const showLocalChanges = () => setViewMode("changes");
export const showCommits = () => setViewMode("commits");

export default function RepoView(props: Props) {
  const minWidth = 200;
  const maxWidth = 600;

  const [search, setSearch] = createSignal("");
  const [isResizing, setIsResizing] = createSignal(false);
  const [prSelectedBranch, setprSelectedBranch] = createSignal(props.repo.activeBranch);
  const [selectedRef, setSelectedRef] = createSignal(props.repo.activeBranch);
  const [modalSwtBranchOpen, setModalSwtBranchOpen] = createSignal(false);
  const [targetBranch, setTargetBranch] = createSignal<string | null>(null);
  const { showLoading, hideLoading } = useLoading();
  const [isUserConfigOpen, setIsUserConfigOpen] = createSignal(false);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = createSignal(false);
  const [tagTargetCommit, setTagTargetCommit] = createSignal<string | null>(null);
  const [branchFromCommit, setBranchFromCommit] = createSignal<CommitActionTarget | null>(null);
  const [cherryPickCommit, setCherryPickCommit] = createSignal<CommitActionTarget | null>(null);
  const [rebaseFrom, setRebaseFrom] = createSignal<CommitActionTarget | null>(null);
  const [revertTarget, setRevertTarget] = createSignal<CommitActionTarget | null>(null);
  const { t } = useApp();

  onUiRequest("repo-config", () => props.repo.path, () => setIsUserConfigOpen(true));

  const createBranchFromCommit = async (name: string, type: string, checkout: boolean, commitHash: string) => {
    showLoading(t("commit_actions").create_branch);
    try {
      const created = await createBranch(name, type, checkout, commitHash, props.repo.path);
      notify.success(t("commit_actions").create_branch, t("commit_actions").branch_created.replace("{{branch}}", created));
      setBranchFromCommit(null);
      await props.refreshBranches(props.repo.path);
      if (checkout) selectBranch(created);
    } catch (error) {
      notify.error(t("commit_actions").create_branch, String(error));
    } finally {
      hideLoading();
    }
  };

  const startResize = () => setIsResizing(true);
  const stopResize = () => setIsResizing(false);
  const onMouseMove = (e: MouseEvent) => {
    if (isResizing()) {
      let newWidth = e.clientX;
      if (newWidth < minWidth) newWidth = minWidth;
      if (newWidth > maxWidth) newWidth = maxWidth;
      setSidebarWidth(newWidth);
    }
  };

  const selectBranch = (branch: string) => {
    setSelectedRef(branch);
    setViewMode("commits");
  }

  // Filtra branches locais e remotas
  const filteredBranches = createMemo(() => {
    const term = search().toLowerCase();
    return props.repo.branches.filter((b) => b.name.toLowerCase().includes(term));
  });

  const filteredRemoteBranches = createMemo(() => {
    const term = search().toLowerCase();
    return props.repo.remoteBranches?.filter((b) =>
      b.toLowerCase().includes(term)
    ).map((name) => {
      let branch: Branch = { name, ahead: 0, behind: 0 };
      return branch;
    });
  });

  const handleActiveBranch = async (path: string, branch: string) => {
    try {
      if (branch === props.repo.activeBranch) return;
      
      const changes = await getLocalChanges(path);

      if (changes.length > 0) {
        setModalSwtBranchOpen(true);
        setTargetBranch(branch);
      } else {
        showLoading(t('branch').changing_branch.replace('{{branch}}', branch));
        await checkoutBranch(path, branch);
        await props.refreshBranches(path);
        notify.success(t('git').git_checkout, `✅ ${t('branch').changed_to_branch.replace('{{branch}}', branch)}`);
      }
    } catch (err) {
      notify.error('Erro', t('branch').error_changing_branch);
    } finally {
      hideLoading();
    }
  };

  async function doStashAndApply() {
    if (!targetBranch()) return;
    try {
      showLoading(t("branch").saving_on_stash);
      await stashChanges(props.repo.path);
      await checkoutBranch(props.repo.path, targetBranch()!);
      await stashPop(props.repo.path);
      await props.refreshBranches(props.repo.path);
      setModalSwtBranchOpen(false);
      notify.success(t("common").success, t("branch").changed_to_branch.replace("{{branch}}", targetBranch()!));
    } catch (error) {
      await props.refreshBranches(props.repo.path).catch(() => undefined);
      notify.error(t("common").error, String(error));
    } finally {
      hideLoading();
    }
  }

  async function doDiscard() {
    if (!targetBranch()) return;
    try {
      showLoading(t("branch").discarting_local);
      await resetHard(props.repo.path);
      await checkoutBranch(props.repo.path, targetBranch()!);
      await props.refreshBranches(props.repo.path);
      setModalSwtBranchOpen(false);
    } catch (error) {
      notify.error(t("common").error, String(error));
    } finally {
      hideLoading();
    }
  }
  
  async function openPullRequestUrl(branch: string) {
    // Sem a branch no remoto, o Azure/GitHub não consegue abrir o PR: avisa e oferece publicar antes.
    await ensureBranchPublished({
      repoPath: props.repo.path,
      branch,
      provider: props.provider,
      refreshBranches: props.refreshBranches,
      onReady: async () => {
        if (props.isLogged) {
          setprSelectedBranch(branch);
          setIsCreateDialogOpen(true);
        } else {
          await openPullRequestRemote(props.repo.path, branch);
        }
      },
    });
  }

  const repoOwner = createMemo(() => {
    const url = props.remoteUrl;
    if (!url) return "";

    try {
      if (url.includes("dev.azure.com/")) {
        return url.split("dev.azure.com/")[1]?.split("/")[0] || "";
      }
      if (url.includes(".visualstudio.com/")) {
        return url.split(".visualstudio.com/")[0].replace("https://", "").split("@").pop() || "";
      }
      if (url.includes("github.com/")) {
        return url.split("github.com/")[1]?.split("/")[0] || "";
      }
    } catch (e) {
      console.error("Erro ao fazer o parse da URL remota:", e);
    }
    return "";
  });

  // Constrói árvores reativas sempre que os arrays filtrados mudam
  const localTree = createMemo(() => buildTree(filteredBranches()));
  const remoteTree = createMemo(() =>
    filteredRemoteBranches() ? buildTree(filteredRemoteBranches()!) : {}
  );

  createEffect(on(
    () => [props.repo.path, props.repo.activeBranch],
    ([newPath, newBranch]) => {
      if (!newPath) return;
      setSelectedRef(newBranch);
    },
  ));

  return (
    <div class="flex min-h-0 min-w-0 flex-1 w-full select-none overflow-hidden bg-gray-200 dark:bg-gray-900"
      onMouseMove={onMouseMove}
      onMouseUp={stopResize}
      onMouseLeave={stopResize}
    >
      {/* Painel esquerdo */}
      <div class="flex min-h-0 min-w-0 shrink-0 flex-col border-r border-gray-300 pt-2 pb-2 pl-2 dark:border-gray-900 overflow-hidden" style={{ width: `${sidebarWidth()}px` }}>
        <div class="container-branch-list mb-2">
          <div class="flex">
            <b title={props.repo.name} class="truncate font-bold mb-2">{props.repo.name}</b>
            <button onClick={() => setIsUserConfigOpen(true)} class="ml-auto text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors">
              <i class="fa-solid fa-user-gear"></i>
            </button>
          </div>
          <button
            class={`px-2 py-1 flex items-center rounded-xl ${
              viewMode() === "changes" ? "bg-blue-600 text-white" : "bg-gray-200 dark:bg-gray-700"
            }`}
            onClick={() => setViewMode("changes")}
          >
            <i class="fa fa-copy"></i> {t('file').updates}
            {(props.repo.localChangesCount ?? props.repo.localChanges?.length ?? 0) > 0 && (
              <span class="ml-auto bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                {props.repo.localChangesCount ?? props.repo.localChanges?.length ?? 0}
              </span>
            )}
          </button>
          <button
            class={`px-2 py-1 text-left rounded-xl ${
              viewMode() === "commits" ? "bg-blue-600 text-white" : "bg-gray-200 dark:bg-gray-700"
            }`}
            onClick={() => setViewMode("commits")}
          >
            <i class="fa fa-code-branch"></i> {t('commits').commits}
          </button>
        </div>

        <div class="container-branch-list min-h-0 min-w-0 flex-1 px-0 overflow-x-hidden overflow-y-auto">
          <div class="relative w-full mb-2 px-2">
            <span class="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400 dark:text-white">
              <i class="fas fa-search"></i>
            </span>
  
            <input
              type="text"
              placeholder={t('repository').search_branch + '...'}
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
              class="w-full pl-10 pr-2 py-1 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:border-gray-900"
            />
          </div>

          <BranchList 
            localTree={localTree()} 
            remoteTree={remoteTree()} 
            localBranchCount={props.repo.branches.length}
            remoteBranchCount={props.repo.remoteBranches?.length ?? 0}
            activeBranch={props.repo.activeBranch}
            repoPath={props.repo.path}
            selectedBranch={selectedRef()}
            onSelectBranch={selectBranch}
            refreshBranches={props.refreshBranches}
            onCreatePR={(branch: string) => openPullRequestUrl(branch)}
            onActivateBranch={(branch: string) => handleActiveBranch(props.repo.path, branch)} 
          />
          <Show when={isCreateDialogOpen()}>
            <CreatePRDialog 
              isOpen={isCreateDialogOpen()} 
              onClose={() => setIsCreateDialogOpen(false)} 
              branches={props.repo.remoteBranches?.map(x => x.replace('origin/', '')) || []}
              provider={props.provider}
              org={repoOwner()}
              repo={props.repo.name}
              currentBranch={prSelectedBranch() || ""}
              onCreatePR={async () => {
                setIsCreateDialogOpen(false);
                props.goToPage("pull-requests");
                notify.success(t('success').pr_created, "");
              }}
            />
          </Show>
          <StashList repo={props.repo} refresh={() => props.refreshBranches(props.repo.path)} />
          <TagList
            repo={props.repo}
            refresh={() => props.refreshBranches(props.repo.path)}
            onSelectTag={(tag: Tag) => {
              setSelectedRef(tag.name);
              setViewMode("commits");
            }}
          />
        </div>
      </div>

      {/* Barra de resize */}
      <div
        class="resize-bar-vertical"
        onMouseDown={startResize}
      ></div>

      {/* Painel direito */}
      {viewMode() === "commits" && (
        <CommitsList 
          repo={props.repo} 
          provider={props.provider}
          org={repoOwner()}
          isLogged={props.isLogged}
          branch={selectedRef() || props.repo.activeBranch}
          onCreateTag={(commit) => setTagTargetCommit(commit.hash)}
          onCreateBranch={setBranchFromCommit}
          onCherryPick={setCherryPickCommit}
          onRevert={setRevertTarget}
          onInteractiveRebase={setRebaseFrom}
        />
      )}
      {viewMode() === "changes" && <LocalChanges repo={props.repo}/>}

      <BranchSwitchModal
        open={modalSwtBranchOpen()}
        branch={targetBranch() ?? ""}
        onCancel={() => setModalSwtBranchOpen(false)}
        onDiscard={doDiscard}
        onStashAndApply={doStashAndApply}
      />

      <UserConfigModal 
        repoPath={props.repo.path} 
        isOpen={isUserConfigOpen()} 
        onClose={() => setIsUserConfigOpen(false)} 
      />

      <CreateTagModal
        open={!!tagTargetCommit()}
        repoPath={props.repo.path}
        targetCommit={tagTargetCommit() ?? ""}
        onClose={() => setTagTargetCommit(null)}
        onCreated={() => props.refreshBranches(props.repo.path)}
      />

      <NewBranchModal
        open={Boolean(branchFromCommit())}
        repoPath={props.repo.path}
        branches={props.repo.branches.map((b) => b.name)}
        baseCommit={branchFromCommit()}
        onCancel={() => setBranchFromCommit(null)}
        onCreate={createBranchFromCommit}
      />

      <CherryPickModal
        repoPath={props.repo.path}
        currentBranch={props.repo.activeBranch || ""}
        commit={cherryPickCommit()}
        onClose={() => setCherryPickCommit(null)}
        onChanged={() => props.refreshBranches(props.repo.path)}
        onResolveConflicts={() => setViewMode("changes")}
      />

      <InteractiveRebaseModal
        repoPath={props.repo.path}
        from={rebaseFrom()}
        onClose={() => setRebaseFrom(null)}
        onChanged={() => props.refreshBranches(props.repo.path)}
        onResolveConflicts={() => setViewMode("changes")}
      />

      <RevertCommitModal
        repoPath={props.repo.path}
        currentBranch={props.repo.activeBranch || ""}
        commit={revertTarget()}
        onClose={() => setRevertTarget(null)}
        onChanged={() => props.refreshBranches(props.repo.path)}
        onResolveConflicts={() => setViewMode("changes")}
      />
    </div>
  );
}
