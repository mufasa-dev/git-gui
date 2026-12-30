import { createSignal, onCleanup, Show } from "solid-js";
import TreeView, { TreeNodeMap }  from "../ui/TreeView";
import ContextMenu, { ContextMenuItem } from "../ui/ContextMenu";
import { notify } from "../../utils/notifications";
import { useLoading } from "../ui/LoadingContext";
import { useApp } from "../../context/AppContext";
import ConfirmModal from "../ui/ConfirmModal";
import { checkoutRemoteBranch, deleteBranch, deleteRemoteBranch, mergeBranch, pullBranchWithoutCheckout, type MergeMode } from "../../services/gitService";
import { remoteAuth } from "../../services/remoteAuth";
import { onUiRequest } from "../../services/commandPalette";
import MergeBranchModal from "./MergeBranchModal";
import BranchCleanupModal from "./BranchCleanupModal";

type Props = {
  localTree: TreeNodeMap;
  remoteTree: TreeNodeMap;
  localBranchCount: number;
  remoteBranchCount: number;
  activeBranch?: string;
  selectedBranch?: string;
  repoPath: string;
  onSelectBranch?: (branch: string) => void;
  onActivateBranch?: (branch: string) => void;
  onCreatePR?: (branch: string) => void;
  refreshBranches: (path: string) => Promise<void>;
};

export default function BranchList(props: Props) {
  const [openBranch, setOpenBranch] = createSignal<boolean>(true);
  const [openRemote, setOpenRemote] = createSignal<boolean>(false);
  const [menuVisible, setMenuVisible] = createSignal(false);
  const [menuPos, setMenuPos] = createSignal({ x: 0, y: 0 });
  const [menuItems, setMenuItems] = createSignal<ContextMenuItem[]>([]);
  const [contextBranch, setContextBranch] = createSignal<string | null>(null);
  const [itemName, setItemName] = createSignal<string>("");
  const [draggedBranch, setDraggedBranch] = createSignal<string | null>(null);
  const [dropTargetBranch, setDropTargetBranch] = createSignal<string | null>(null);
  const [pointerBranch, setPointerBranch] = createSignal<string | null>(null);
  const [pointerDragging, setPointerDragging] = createSignal(false);
  const [mergeSource, setMergeSource] = createSignal<string | null>(null);
  const [mergeTarget, setMergeTarget] = createSignal<string | null>(null);
  const [cleanupOpen, setCleanupOpen] = createSignal(false);
  const { showLoading, hideLoading } = useLoading();
  const [openModalConfirm, setModalConfirmOpen] = createSignal<{ id: string } | null>(null);
  const [modalConfirmTitle, setModalConfirmTitle] = createSignal<string>("");
  const [modalConfirmMessage, setModalConfirmMessage] = createSignal<string>("");
  const [modalConfirmOnExecute, setModalConfirmOnExecute] = createSignal<() => void>(() => {});
  const [modalConfirmOnCancel, setModalConfirmOnCancel] = createSignal<() => void>(() => {});
  const { t } = useApp();

  const clearDragState = () => {
    setDraggedBranch(null);
    setDropTargetBranch(null);
    setPointerBranch(null);
    setPointerDragging(false);
  };

  const handleBranchDragStart = (e: DragEvent, branch: string) => {
    setPointerBranch(null);
    setPointerDragging(false);
    setDraggedBranch(branch);
    setDropTargetBranch(null);
    e.dataTransfer?.setData("text/plain", branch);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  };

  const handleBranchDragOver = (e: DragEvent, branch: string) => {
    const source = draggedBranch();
    if (!source || source === branch) {
      setDropTargetBranch(null);
      return;
    }

    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    setDropTargetBranch(branch);
  };

  const handleBranchDrop = (e: DragEvent, targetBranch: string) => {
    e.preventDefault();
    const sourceBranch = draggedBranch() || e.dataTransfer?.getData("text/plain");
    clearDragState();

    if (!sourceBranch || sourceBranch === targetBranch) return;

    setMergeSource(sourceBranch);
    setMergeTarget(targetBranch);
  };

  const handleBranchPointerDown = (_e: PointerEvent, branch: string) => {
    setPointerBranch(branch);
    setPointerDragging(false);
  };

  const handleBranchPointerMove = (_e: PointerEvent, targetBranch: string | null) => {
    const sourceBranch = pointerBranch();
    if (!sourceBranch) return;

    setPointerDragging(true);
    setDraggedBranch(sourceBranch);
    setDropTargetBranch(targetBranch && targetBranch !== sourceBranch ? targetBranch : null);
  };

  const handleBranchPointerUp = (_e: PointerEvent, targetBranch: string | null) => {
    const sourceBranch = pointerBranch();
    const wasDragging = pointerDragging();
    clearDragState();

    if (!wasDragging || !sourceBranch || !targetBranch || sourceBranch === targetBranch) return;

    setMergeSource(sourceBranch);
    setMergeTarget(targetBranch);
  };

  const confirmMerge = async (mode: MergeMode, message?: string) => {
    const sourceBranch = mergeSource();
    const targetBranch = mergeTarget();
    if (!sourceBranch || !targetBranch) return;

    setMergeSource(null);
    setMergeTarget(null);

    const fill = (text: string) => text.replace("{{source}}", sourceBranch).replace("{{target}}", targetBranch);
    try {
      showLoading(fill(t("merge_options").merging));
      const result = await mergeBranch(props.repoPath, sourceBranch, targetBranch, mode, message);
      // Parar com conflito não é erro: a faixa no topo conduz a partir daqui.
      if (result.status === "conflict") notify.info("Git Merge", t("operation").started_conflict);
      else if (result.status === "up-to-date") notify.info("Git Merge", fill(t("merge_options").up_to_date));
      else notify.success("Git Merge", fill(mode === "squash" ? t("merge_options").squash_done : t("merge_options").done));
    } catch (err: unknown) {
      const errorMessage = typeof err === "string" ? err : String(err);
      notify.error(t("merge_options").failed, errorMessage);
      console.error("Erro Git Merge:", errorMessage);
    } finally {
      hideLoading();
      // Mesmo com erro o checkout do destino pode ter acontecido.
      await props.refreshBranches(props.repoPath);
    }
  };

  const openContextMenu = (e: MouseEvent, branch: string) => {
    e.preventDefault();
    setContextBranch(branch);
    
    let items = [];
    let isNotActiveBranch = branch != props.activeBranch;

    if (isNotActiveBranch) {
      items.push({ 
        label: t("merge_options").merge_into.replace("{{target}}", props.activeBranch ?? "") + "...",
        action: () => {
          setMergeSource(branch);
          setMergeTarget(props.activeBranch ?? null);
        }
      });
      items.push({
        label: t("git").pull,
        action: async () => {
          try {
            showLoading(`Atualizando ${branch}...`);
            const { provider, token } = await getRemoteAuth();
            await pullBranchWithoutCheckout(props.repoPath, branch, token, provider);
            notify.success("Git Pull", `Branch '${branch}' atualizada com sucesso!`);
            await props.refreshBranches(props.repoPath);
          } catch (error: unknown) {
            notify.error("Erro no Pull", typeof error === "string" ? error : String(error));
          } finally {
            hideLoading();
          }
        },
      });
    }

    items.push({ 
      label: t('pr').create_pull_request, action: async () => {
        if (props.onCreatePR) {
          props.onCreatePR(branch);
        }
      } 
    });

    if (isNotActiveBranch) {
      items.push({ 
        label: t('git').delete_branch, 
        action: async () => {
          try {
            showLoading("Deletando branch...");
            await deleteBranch(props.repoPath, branch, false);
            
            notify.success('Git Delete Branch', `Branch ${branch} apagada com sucesso!`);
            await props.refreshBranches(props.repoPath!);
            
          } catch (error: any) {
            hideLoading();
            if (error.includes("not fully merged")) {
              setModalConfirmTitle(t('common').confirm_remove);
              setModalConfirmMessage(
                `A branch '${branch}' não foi mesclada. Deseja forçar a exclusão (perder alterações)?`
              );
              setModalConfirmOnExecute(() => async () => {
                try {
                  showLoading("Forçando exclusão da branch...");
                  await deleteBranch(props.repoPath, branch, true);
                  notify.success('Git Delete Branch', `Branch ${branch} apagada à força!`);
                  await props.refreshBranches(props.repoPath!);
                } catch (forceError: any) {
                  notify.error('Erro ao deletar', forceError);
                }
              });
              setModalConfirmOnCancel(() => () => {
                setModalConfirmOpen(null);
                notify.error('Erro ao deletar branch', error);
              });
              setModalConfirmOpen({ id: branch });
            } else {
              
            }
          } finally {
            hideLoading();
          }
        } 
      });
    }

    setItemName(getBranchName(branch));
    setMenuItems(items);
    setMenuPos({ x: e.clientX, y: e.clientY });
    setMenuVisible(true);
  }

  const openRemoteContextMenu = (e: MouseEvent, branch: string) => {
    e.preventDefault();
    setContextBranch(branch);
    
    let items = [];
    let isNotActiveBranch = branch != props.activeBranch;

    if (isNotActiveBranch) {
      items.push({ 
        label: t("branch").checkout_remote_branch, 
        action: () => checkoutRemote(branch)
      });
      items.push({ 
        label: t("branch").delete_remote_branch +  " (Origin)", 
        action: async () => {
          setModalConfirmTitle(t('common').confirm_remove);
          setModalConfirmMessage(
            `Tem certeza que deseja apagar a branch '${branch}' no servidor remoto (origin)?\n\nEsta ação não pode ser desfeita.`
          );

          setModalConfirmOnExecute(() => async () => {
            try {
              showLoading("Deletando branch remota...");
              await deleteRemoteBranch(props.repoPath!, branch, "origin");
              
              hideLoading();
              notify.success('Git Remote', `Branch '${branch}' removida do servidor com sucesso!`);
              
              await props.refreshBranches(props.repoPath!);
              
            } catch (err: unknown) {
              const errorMessage = typeof err === 'string' ? err : String(err);
              
              notify.error('Erro ao deletar remota', errorMessage);
              console.error("Erro Git Remote:", errorMessage);
            } finally {
              hideLoading();
            }
          });

          try {
            showLoading("Deletando branch remota...");
            const { provider, token } = await getRemoteAuth();
            await deleteRemoteBranch(props.repoPath!, branch, "origin", token, provider);
            
            hideLoading();
            notify.success('Git Remote', `Branch '${branch}' removida do servidor com sucesso!`);
            
            await props.refreshBranches(props.repoPath!);
            
          } catch (err: unknown) {
            const errorMessage = typeof err === 'string' ? err : String(err);
            
            // Erros comuns aqui: Falha de autenticação ou branch protegida (main/master)
            notify.error('Erro ao deletar remota', errorMessage);
            console.error("Erro Git Remote:", errorMessage);
          } finally {
            hideLoading();
          }
        } 
      });
    }

    setItemName(getBranchName(branch));
    setMenuItems(items);
    setMenuPos({ x: e.clientX, y: e.clientY });
    setMenuVisible(true);
  }

  function getBranchName(fullBranchPath: string): string {
    return fullBranchPath.split('/').pop() || '';
  }

  const getRemoteAuth = () => remoteAuth(props.repoPath);

  const checkoutRemote = async (branch: string) => {
    try {
      showLoading("Checkout branch remota...");
      await checkoutRemoteBranch(props.repoPath, branch);
      notify.success('Git Remote', `Mudou para Branch '${branch}'`);
      props.refreshBranches(props.repoPath!);
    } catch (err: unknown) {
      const errorMessage = typeof err === 'string' ? err : String(err);
      notify.error('Erro ao mudar para branch remota', errorMessage);
      console.error("Erro Git Remote:", errorMessage);
    } finally {
      hideLoading();
    }
  }

  // Pedidos vindos da paleta de comandos.
  onUiRequest("branch-cleanup", () => props.repoPath, () => setCleanupOpen(true));
  onUiRequest("checkout", () => props.repoPath, ({ branch, remote }) => {
    if (remote) void checkoutRemote(branch);
    else props.onActivateBranch?.(branch);
  });

  const hideContextMenu = () => {
    setMenuVisible(false);
    setContextBranch(null);
  };

  document.addEventListener("click", hideContextMenu);
  onCleanup(() => document.removeEventListener("click", hideContextMenu));

  return (
    <div class="space-y-3">
      <div class="border-t border-gray-300 dark:border-gray-700">
        <div class="flex items-center border-b border-gray-300 dark:border-gray-700">
        <button
          class="flex min-w-0 flex-1 items-center px-2 py-2 cursor-pointer text-left bg-transparent shadow-none"
          onClick={() => setOpenBranch(!openBranch())}
        >
          <i class="fa fa-laptop text-blue-500 mr-2"></i>
          <b class="text-sm">{t("git").local}</b>
          <span class="ml-2 text-[10px] rounded-full px-1.5 py-0.5 bg-blue-500/20 text-blue-600 dark:text-blue-300">{props.localBranchCount}</span>
          <i class={`fa-solid ml-auto text-xs ${openBranch() ? "fa-angle-down" : "fa-angle-right"}`}></i>
        </button>
        <button
          type="button"
          class="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-200 hover:text-blue-600 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-blue-300"
          title={t("branch_cleanup").button_hint}
          aria-label={t("branch_cleanup").button_hint}
          onClick={() => setCleanupOpen(true)}
        >
          <i class="fa-solid fa-broom text-xs"></i>
        </button>
        </div>
        <Show when={openBranch()}>
          <div class="pr-2 mt-1">
            <TreeView
              tree={props.localTree}
              activeBranch={props.activeBranch}
              selectedBranch={props.selectedBranch}
              onSelectBranch={props.onSelectBranch}
              onActivateBranch={props.onActivateBranch}
              openContextMenu={openContextMenu}
              contextBranch={menuVisible() ? contextBranch() : null}
              enableBranchDrag={true}
              draggedBranch={draggedBranch()}
              dropTargetBranch={dropTargetBranch()}
              onBranchDragStart={handleBranchDragStart}
              onBranchDragOver={handleBranchDragOver}
              onBranchDrop={handleBranchDrop}
              onBranchDragEnd={clearDragState}
              onBranchPointerDown={handleBranchPointerDown}
              onBranchPointerMove={handleBranchPointerMove}
              onBranchPointerUp={handleBranchPointerUp}
              onBranchPointerCancel={clearDragState}
            />
          </div>
        </Show>
      </div>

      <div class="border-t border-gray-300 dark:border-gray-700">
        <button
          class="flex items-center w-full px-2 py-2 cursor-pointer text-left bg-transparent border-b border-gray-300 dark:border-gray-700 shadow-none"
          onClick={() => setOpenRemote(!openRemote())}
        >
          <i class="fa fa-earth-americas text-purple-500 mr-2"></i>
          <b class="text-sm">{t("git").remote}</b>
            <span class="ml-2 text-[10px] rounded-full px-1.5 py-0.5 bg-purple-500/20 text-purple-600 dark:text-purple-300">{props.remoteBranchCount}</span>
          <i class={`fa-solid ml-auto text-xs ${openRemote() ? "fa-angle-down" : "fa-angle-right"}`}></i>
        </button>
        <Show when={openRemote()}>
          <div class="mt-1">
            <TreeView
              tree={props.remoteTree}
              activeBranch={props.activeBranch}
              onActivateBranch={checkoutRemote}
              selectedBranch={props.selectedBranch}
              onSelectBranch={props.onSelectBranch}
              openContextMenu={openRemoteContextMenu}
              contextBranch={menuVisible() ? contextBranch() : null}
            />
          </div>
        </Show>
      </div>

      <Show when={menuVisible()}>
        <ContextMenu
          name={itemName()}
          items={menuItems()}
          position={menuPos()}
          onClose={hideContextMenu}
        />
      </Show>
      <Show when={openModalConfirm()}>
          <ConfirmModal 
              isOpen={openModalConfirm() !== null}
              title={modalConfirmTitle()}
              message={modalConfirmMessage()}
              confirmText={t('common').delete}
              isDanger={true}
              onConfirm={() => modalConfirmOnExecute()()}
              onCancel={() => modalConfirmOnCancel()()}
          />
      </Show>

      <BranchCleanupModal
        open={cleanupOpen()}
        repoPath={props.repoPath}
        onClose={() => setCleanupOpen(false)}
        onChanged={() => props.refreshBranches(props.repoPath)}
      />

      <MergeBranchModal
        repoPath={props.repoPath}
        open={mergeSource() !== null && mergeTarget() !== null}
        sourceBranch={mergeSource() ?? ""}
        targetBranch={mergeTarget() ?? ""}
        onCancel={() => {
          setMergeSource(null);
          setMergeTarget(null);
        }}
        onConfirm={confirmMerge}
      />
    </div>
  );
}
