import { createSignal, createEffect, createMemo, on, onCleanup, onMount, batch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { Repo } from "../models/Repo.model";
import { Commit } from "../models/Commit.model";
import { useApp } from "../context/AppContext";
import Dialog from "../components/ui/Dialog";
import { CommitDetailsModal } from "../components/commits/CommitDetailsModal";
import {
  listBranchFiles, getBranchFileContent, getBranchFilePage, getLastCommitForPath,
  listDirectoryQuick, streamDirectoryCommits, getPathHistory, getCommitDetails, getBranchFileMetadata,
  loadGitImage, cancelDirectoryCommits, listWorktreeFiles, listWorktreeDirectory, loadLocalImage,
} from "../services/gitService";
import { FileSidebar, type SidebarMode } from "../components/files/FileSidebar";
import { CodeSearchPanel } from "../components/files/CodeSearchPanel";
import { FileViewerContainer, type DirectoryEntry, type ReadmeState, type RevealTarget } from "../components/files/FileViewerContainer";
import { UNSUPPORTED_EXTENSIONS, isAudioFile } from "../utils/file";

const README_PATTERN = /^readme(\.(md|markdown|mdown|mkd|txt))?$/i;

/** README preferido da pasta: `.md`/`.markdown` antes de `README` sem extensão e `.txt`. */
function findReadme(entries: DirectoryEntry[]) {
  const candidates = entries.filter((entry) => !entry.isDir && README_PATTERN.test(entry.name));
  const rank = (name: string) => (/\.(md|markdown|mdown|mkd)$/i.test(name) ? 0 : /\.txt$/i.test(name) ? 2 : 1);
  return candidates.sort((a, b) => rank(a.name) - rank(b.name))[0];
}

export default function FileList(props: {
  repo: Repo;
  branch?: string;
  onBranchChange?: (branch: string) => void;
}) {
  const [sidebarWidth, setSidebarWidth] = createSignal(300);
  const [isResizing, setIsResizing] = createSignal(false);
  const [selectedBranch, setSelectedBranch] = createSignal(props.branch || props.repo.activeBranch || "");
  const [branchFiles, setBranchFiles] = createSignal<string[]>([]);
  const [treeLoading, setTreeLoading] = createSignal(false);
  const [selectedFilePath, setSelectedFilePath] = createSignal<string[]>([""]);
  const [selectedIsDir, setSelectedIsDir] = createSignal(true);

  // Pasta
  const [directory, setDirectory] = createStore<{ entries: DirectoryEntry[]; loading: boolean; error: boolean }>({
    entries: [],
    loading: true,
    error: false,
  });
  const [readme, setReadme] = createSignal<ReadmeState | null>(null);

  // Arquivo
  const [fileContent, setFileContent] = createSignal<string | null>(null);
  const [fileLoading, setFileLoading] = createSignal(false);
  const [fileError, setFileError] = createSignal(false);
  const [isImage, setIsImage] = createSignal(false);
  const [isAudio, setIsAudio] = createSignal(false);
  const [isBinary, setIsBinary] = createSignal(false);
  const [isPreviewLimited, setIsPreviewLimited] = createSignal(false);
  const [fileMeta, setFileMeta] = createSignal<{ size: number; lines: number | null } | null>(null);
  const [nextLine, setNextLine] = createSignal<number | null>(null);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);

  // Último commit e histórico
  const [lastCommit, setLastCommit] = createSignal<Commit | null>(null);
  const [lastCommitLoading, setLastCommitLoading] = createSignal(false);
  const [pathHistory, setPathHistory] = createSignal<Commit[] | null>(null);
  const [showHistory, setShowHistory] = createSignal(false);

  // Edição / comparação
  const [isEditing, setIsEditing] = createSignal(false);
  const [editorDirty, setEditorDirty] = createSignal(false);
  const [isComparing, setIsComparing] = createSignal(false);

  const [showModalCommitDetails, setModalCommitDetails] = createSignal(false);
  const [selectedCommit, setSelectedCommit] = createSignal<any>(null);
  const [searchTerm, setSearchTerm] = createSignal("");

  // Pesquisa no conteúdo (aba "Pesquisar" da barra lateral)
  const [sidebarMode, setSidebarMode] = createSignal<SidebarMode>("files");
  const [searchFocusNonce, setSearchFocusNonce] = createSignal(0);
  /** Linha aberta a partir de um resultado da pesquisa (rola e destaca no visualizador). */
  const [reveal, setReveal] = createSignal<RevealTarget | null>(null);

  const { t, locale } = useApp();

  // Cada tipo de carregamento tem seu contador: respostas de uma pasta/arquivo
  // que o usuário já deixou para trás são descartadas.
  let treeRequest = 0;
  let directoryRequest = 0;
  let fileRequest = 0;
  let lastCommitRequest = 0;

  // Memos: `props.repo` vira um objeto novo a cada atualização de status; sem eles os
  // efeitos rodariam de novo à toa e a tela voltaria para a raiz.
  const repoPath = createMemo(() => props.repo.path);
  const activeBranch = createMemo(() => props.repo.activeBranch);
  const localChanges = createMemo(() => props.repo.localChanges);
  const gitRevision = createMemo(() => props.repo.gitRevision);

  const isCurrentBranch = createMemo(() => !!selectedBranch() && selectedBranch() === activeBranch());
  /** Na branch atual, arquivos e pastas vêm do disco (como estão agora), não do git. */
  const isWorktree = isCurrentBranch;
  const currentPath = () => selectedFilePath()[0] ?? "";

  /** Status de cada arquivo alterado na pasta (a alteração não adicionada vence a preparada). */
  const changeStatus = createMemo(() => {
    const statuses = new Map<string, string>();
    if (!isWorktree()) return statuses;
    for (const change of localChanges() ?? []) {
      const path = change.path.replace(/\\/g, "/");
      if (!change.staged || !statuses.has(path)) statuses.set(path, change.status);
    }
    return statuses;
  });

  /** Status de um item: o do arquivo, ou "changed" para pasta com algo alterado dentro. */
  const getChangeStatus = (path: string, isDir: boolean) => {
    const statuses = changeStatus();
    if (statuses.size === 0) return undefined;
    if (!isDir) return statuses.get(path);
    const prefix = path ? `${path}/` : "";
    for (const changed of statuses.keys()) {
      if (changed.startsWith(prefix)) return "changed";
    }
    return undefined;
  };

  const confirmLeaveEditor = () =>
    !isEditing() || !editorDirty() || window.confirm(t("file").discard_changes_confirm);

  const resetFileState = () => {
    fileRequest++;
    batch(() => {
      setFileContent(null);
      setFileLoading(false);
      setFileError(false);
      setIsImage(false);
      setIsAudio(false);
      setIsBinary(false);
      setIsPreviewLimited(false);
      setFileMeta(null);
      setNextLine(null);
      setIsLoadingMore(false);
      setIsEditing(false);
      setEditorDirty(false);
      setIsComparing(false);
    });
  };

  // Troca de repositório: volta para a branch informada.
  createEffect(on(repoPath, () => {
    setSelectedBranch(props.branch || props.repo.activeBranch || "");
  }));

  createEffect(() => {
    const actualPath = selectedFilePath()[0];
    if (showHistory() && actualPath !== undefined) void loadPathHistory(actualPath);
  });

  // Branch (ou repositório) nova: árvore e raiz carregam em paralelo, sem bloquear a tela.
  // `isWorktree` entra na lista porque a branch selecionada pode virar (ou deixar
  // de ser) a atual depois de um checkout.
  createEffect(on([selectedBranch, repoPath, isWorktree], ([branch, path]) => {
    if (!branch || !path) return;
    setShowHistory(false);
    void loadTree(path, branch);
    openDirectory("");
  }));

  // Na branch atual, a pasta muda sem commit: quando as alterações locais (ou o
  // HEAD) mudam, atualiza a árvore, a pasta aberta e o arquivo aberto, sem piscar a tela.
  createEffect(on(
    [localChanges, gitRevision],
    (_, previous) => {
      if (!previous || !isWorktree()) return;
      void loadTree(props.repo.path, selectedBranch(), true);
      if (showHistory()) return;
      if (selectedIsDir()) {
        openDirectory(currentPath(), true);
      } else if (!isEditing() && currentPath()) {
        const path = currentPath();
        const wasChanged = (previous[0] ?? []).some((change) => change.path.replace(/\\/g, "/") === path);
        if (wasChanged || changeStatus().has(path)) void openFile(path);
      }
    },
  ));

  const loadTree = async (repoPath: string, branch: string, quiet = false) => {
    const request = ++treeRequest;
    const worktree = isWorktree();
    if (!quiet) {
      setTreeLoading(true);
      setBranchFiles([]);
    }
    try {
      const files = worktree ? await listWorktreeFiles(repoPath) : await listBranchFiles(repoPath, branch);
      if (request !== treeRequest) return;
      setBranchFiles(files);
    } catch (error) {
      console.error("Erro ao listar arquivos da branch:", error);
    } finally {
      if (request === treeRequest) setTreeLoading(false);
    }
  };

  // ── Pasta ──────────────────────────────────────────────────────────────

  // Os commits chegam um a um; agrupamos as atualizações por quadro para não
  // renderizar a tabela a cada mensagem.
  let pendingCommits = new Map<string, Commit | null>();
  let flushHandle: number | undefined;
  const flushCommits = () => {
    flushHandle = undefined;
    if (pendingCommits.size === 0) return;
    const updates = pendingCommits;
    pendingCommits = new Map();
    setDirectory("entries", produce((entries) => {
      for (const entry of entries) {
        if (updates.has(entry.path)) {
          entry.lastCommit = updates.get(entry.path) ?? null;
          entry.commitLoaded = true;
        }
      }
    }));
  };
  onCleanup(() => {
    if (flushHandle !== undefined) cancelAnimationFrame(flushHandle);
  });

  /** `quiet`: recarrega a pasta já aberta mantendo o que está na tela até a resposta chegar. */
  const openDirectory = (path: string, quiet = false) => {
    const request = ++directoryRequest;
    const repoPath = props.repo.path;
    const branch = selectedBranch();
    const worktree = isWorktree();
    const previousCommits = new Map(
      quiet ? directory.entries.filter((entry) => entry.commitLoaded).map((entry) => [entry.path, entry.lastCommit]) : [],
    );

    pendingCommits = new Map();
    if (!quiet) {
      resetFileState();
      batch(() => {
        setSelectedFilePath([path]);
        setSelectedIsDir(true);
        setDirectory({ entries: [], loading: true, error: false });
        setReadme(null);
      });
      void loadLastCommit(path);
    }

    void (async () => {
      try {
        const quick = worktree
          ? await listWorktreeDirectory(repoPath, path)
          : await listDirectoryQuick(repoPath, branch, path);
        if (request !== directoryRequest) return;
        setDirectory({
          entries: quick.map((entry) => {
            const lastCommit = entry.lastCommit ?? previousCommits.get(entry.path) ?? null;
            return { ...entry, lastCommit, commitLoaded: !!entry.lastCommit || previousCommits.has(entry.path) };
          }),
          loading: false,
          error: false,
        });

        const readmeEntry = findReadme(directory.entries);
        if (readmeEntry) void loadReadme(request, repoPath, branch, readmeEntry.path, path, worktree, quiet);
        else if (quiet) setReadme(null);

        if (quick.length > 0 && !directory.entries.every((entry) => entry.commitLoaded)) {
          try {
            await streamDirectoryCommits(repoPath, branch, path, (update) => {
              if (request !== directoryRequest) return;
              pendingCommits.set(update.path, update.lastCommit);
              if (flushHandle === undefined) flushHandle = requestAnimationFrame(flushCommits);
            });
          } catch (error) {
            // Pasta nova (ainda não commitada) não existe na branch: fica sem último commit.
            if (!worktree) throw error;
          }
          if (request === directoryRequest) {
            flushCommits();
            // Itens que o git não conseguiu resolver deixam de mostrar o "carregando".
            setDirectory("entries", produce((entries) => {
              for (const entry of entries) entry.commitLoaded = true;
            }));
          }
        }
      } catch (error) {
        console.error("Erro ao carregar a pasta:", error);
        if (request === directoryRequest) setDirectory({ entries: [], loading: false, error: true });
      }
    })();
  };

  const loadReadme = async (
    request: number, repoPath: string, branch: string, readmePath: string, folder: string, worktree: boolean, quiet = false,
  ) => {
    if (!quiet || readme()?.path !== readmePath) setReadme({ path: readmePath, folder, content: null, loading: true });
    try {
      const data = await getBranchFileContent(repoPath, branch, readmePath, worktree);
      if (request !== directoryRequest) return;
      setReadme({ path: readmePath, folder, content: data.isBinary ? null : data.content, loading: false });
    } catch {
      if (request === directoryRequest) setReadme(null);
    }
  };

  // ── Arquivo ────────────────────────────────────────────────────────────

  const openFile = async (path: string) => {
    directoryRequest++;
    void cancelDirectoryCommits(props.repo.path).catch(() => undefined);
    resetFileState();
    const request = fileRequest;
    const repoPath = props.repo.path;
    const branch = selectedBranch();
    const worktree = isWorktree();

    batch(() => {
      setSelectedFilePath([path]);
      setSelectedIsDir(false);
      setReadme(null);
      setFileLoading(true);
    });
    void loadLastCommit(path);

    const extension = path.substring(path.lastIndexOf(".")).toLowerCase();
    try {
      // Áudio: carrega como data URL (disco ou branch) e mostra o player embutido.
      if (isAudioFile(path)) {
        batch(() => {
          setIsAudio(true);
          setFileContent(null);
        });
        const [data, src] = await Promise.all([
          getBranchFileMetadata(repoPath, branch, path, worktree).catch(() => null),
          worktree
            ? loadLocalImage(`${repoPath.replace(/[\\/]+$/, "")}/${path.replace(/^[\\/]+/, "")}`)
            : loadGitImage(repoPath, branch, path),
        ]);
        if (request !== fileRequest) return;
        batch(() => {
          if (data) setFileMeta({ size: data.size, lines: null });
          setFileContent(src);
        });
        return;
      }

      if (UNSUPPORTED_EXTENSIONS.includes(extension)) {
        const data = await getBranchFileMetadata(repoPath, branch, path, worktree);
        if (request !== fileRequest) return;
        batch(() => {
          setIsBinary(data.isBinary);
          setIsPreviewLimited(!data.isPreviewable);
          setFileMeta({ size: data.size, lines: null });
          setFileContent("");
        });
        return;
      }

      const data = await getBranchFileContent(repoPath, branch, path, worktree);
      if (request !== fileRequest) return;
      batch(() => {
        setIsImage(data.isImage);
        setIsBinary(data.isBinary);
        setIsPreviewLimited(!data.isPreviewable);
        setNextLine(data.nextLine ?? (data.truncated ? data.lineCount : null));
        setFileContent(data.content);
        setFileMeta({ size: data.size, lines: data.lineCount });
      });
    } catch (error) {
      console.error("Erro ao carregar o arquivo:", error);
      if (request === fileRequest) setFileError(true);
    } finally {
      if (request === fileRequest) setFileLoading(false);
    }
  };

  const handleFileClick = (path: string, isFile: boolean) => {
    if (!confirmLeaveEditor()) return;
    setReveal(null);
    if (path === "") setShowHistory(false);
    if (isFile) void openFile(path);
    else openDirectory(path);
  };

  /** Link relativo vindo de um README: pode ser arquivo ou pasta. */
  const handleRepoLink = (path: string) => {
    const isFile = branchFiles().includes(path);
    handleFileClick(path, isFile);
  };

  const loadMoreFileContent = async () => {
    const path = currentPath();
    const branch = selectedBranch();
    const startLine = nextLine();
    if (!path || !branch || startLine === null || isLoadingMore() || isPreviewLimited()) return;

    setIsLoadingMore(true);
    try {
      const data = await getBranchFilePage(props.repo.path, branch, path, startLine, isWorktree());
      if (currentPath() !== path || selectedBranch() !== branch) return;

      setFileContent((previous) => `${previous || ""}${data.content}`);
      setNextLine(data.nextLine ?? (data.truncated ? startLine + (data.lineCount || 0) : null));
      setFileMeta((previous) => previous
        ? { ...previous, lines: (previous.lines || 0) + (data.lineCount || 0) }
        : previous);
    } catch (error) {
      console.error("Erro ao carregar a próxima página do arquivo:", error);
    } finally {
      setIsLoadingMore(false);
    }
  };

  /** Abre o arquivo de um resultado da pesquisa e leva o visualizador até a linha. */
  const openSearchMatch = async (path: string, line: number, pattern: RegExp | null) => {
    if (!confirmLeaveEditor()) return;
    batch(() => {
      setShowHistory(false);
      setIsEditing(false);
      setEditorDirty(false);
      setIsComparing(false);
    });

    if (selectedIsDir() || currentPath() !== path || fileError() || fileContent() === null) {
      setReveal(null);
      await openFile(path);
    }

    // Arquivo grande vem em páginas: carrega até a linha do resultado.
    const loadedLines = () => (fileContent()?.match(/\n/g)?.length ?? 0) + 1;
    for (let guard = 0; guard < 500 && currentPath() === path && nextLine() !== null && loadedLines() < line; guard++) {
      if (isLoadingMore()) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      const before = loadedLines();
      await loadMoreFileContent();
      if (loadedLines() === before) break; // a página não carregou: para em vez de insistir
    }

    if (currentPath() !== path) return;
    setReveal({ path, line, pattern, nonce: Date.now() });
  };

  const openSearch = () => {
    setSidebarMode("search");
    setSearchFocusNonce((value) => value + 1);
  };

  // Ctrl+Shift+F abre a pesquisa no conteúdo, como no VS Code.
  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  const handleGoBack = (path: string) => {
    if (!path || path === ".") return;
    const parts = path.split("/");
    parts.pop();
    handleFileClick(parts.join("/"), false);
  };

  const loadLastCommit = async (path: string) => {
    const request = ++lastCommitRequest;
    setLastCommitLoading(true);
    setLastCommit(null);
    try {
      const commit = await getLastCommitForPath(props.repo.path, selectedBranch(), path);
      if (request === lastCommitRequest) setLastCommit(commit);
    } catch {
      if (request === lastCommitRequest) setLastCommit(null);
    } finally {
      if (request === lastCommitRequest) setLastCommitLoading(false);
    }
  };

  const loadPathHistory = async (path: string) => {
    setPathHistory(null);
    try {
      setPathHistory(await getPathHistory(props.repo.path, selectedBranch(), path));
    } catch {
      setPathHistory(null);
    }
  };

  const filteredFiles = createMemo(() => {
    const term = searchTerm().toLowerCase();
    const statuses = changeStatus();
    return branchFiles()
      .filter((path) => !term || path.toLowerCase().includes(term))
      .map((path) => ({ path, status: statuses.get(path) ?? "" }));
  });

  const loadReadmeImage = (path: string) => isWorktree()
    ? loadLocalImage(`${props.repo.path.replace(/[\\/]+$/, "")}/${path.replace(/^[\\/]+/, "")}`)
    : loadGitImage(props.repo.path, selectedBranch(), path);

  async function selectCommit(hash: string) {
    const details = await getCommitDetails(props.repo.path, hash);
    setSelectedCommit({ ...details, _ts: Date.now() });
    setModalCommitDetails(true);
  }

  const branchOptions = createMemo(() => [
    ...(props.repo.branches ?? []).map((branch) => branch.name),
    ...(props.repo.remoteBranches ?? []),
  ]);

  return (
    <div class="flex h-full w-full select-none bg-gray-200 dark:bg-gray-900 text-gray-800 dark:text-gray-200"
      onMouseMove={(e) => isResizing() && setSidebarWidth(Math.min(600, Math.max(200, e.clientX)))}
      onMouseUp={() => setIsResizing(false)}
    >
      <FileSidebar
        repo={props.repo}
        selectedBranch={selectedBranch()}
        searchTerm={searchTerm()}
        setSearchTerm={setSearchTerm}
        filteredFiles={filteredFiles()}
        loading={treeLoading()}
        showStatus={isWorktree()}
        selectedFilePath={selectedFilePath()}
        onBranchChange={(branch) => {
          if (!confirmLeaveEditor()) return;
          setSelectedBranch(branch);
          props.onBranchChange?.(branch);
        }}
        onFileClick={handleFileClick}
        sidebarWidth={sidebarWidth()}
        isResizing={isResizing()}
        setIsResizing={setIsResizing}
        mode={sidebarMode()}
        onModeChange={(mode) => (mode === "search" ? openSearch() : setSidebarMode(mode))}
        searchPanel={
          <CodeSearchPanel
            repoPath={props.repo.path}
            branch={selectedBranch()}
            isWorktree={isWorktree()}
            focusNonce={searchFocusNonce()}
            selected={reveal() && !selectedIsDir() ? { path: reveal()!.path, line: reveal()!.line } : null}
            onOpenMatch={(path, line, pattern) => void openSearchMatch(path, line, pattern)}
            t={t}
          />
        }
        t={t}
      />

      <FileViewerContainer
        repoName={props.repo.name}
        repoPath={props.repo.path}
        selectedBranch={selectedBranch()}
        activeBranch={props.repo.activeBranch}
        branchOptions={branchOptions()}
        isCurrentBranch={isCurrentBranch()}
        isWorktree={isWorktree()}
        getChangeStatus={getChangeStatus}
        selectedFilePath={selectedFilePath()}
        isDirectory={selectedIsDir()}
        directoryEntries={directory.entries}
        directoryLoading={directory.loading}
        directoryError={directory.error}
        readme={readme()}
        loadReadmeImage={loadReadmeImage}
        onReadmeLink={handleRepoLink}
        fileContent={fileContent()}
        fileLoading={fileLoading()}
        fileError={fileError()}
        pathHistory={pathHistory()}
        lastCommit={lastCommit()}
        lastCommitLoading={lastCommitLoading()}
        fileMeta={fileMeta()}
        isImage={isImage()}
        isAudio={isAudio()}
        isBinary={isBinary()}
        previewLimited={isPreviewLimited()}
        hasMoreContent={nextLine() !== null}
        isLoadingMore={isLoadingMore()}
        onLoadMore={loadMoreFileContent}
        reveal={reveal()}
        showHistory={showHistory()}
        setShowHistory={setShowHistory}
        isEditing={isEditing()}
        setIsEditing={(value) => {
          if (!value && !confirmLeaveEditor()) return;
          setIsEditing(value);
          if (!value) {
            setEditorDirty(false);
            // Na cópia local, o que foi salvo no editor passa a ser o conteúdo exibido.
            if (isWorktree() && currentPath()) void openFile(currentPath());
          }
        }}
        onEditorDirtyChange={setEditorDirty}
        isComparing={isComparing()}
        setIsComparing={setIsComparing}
        onFileClick={handleFileClick}
        onGoBack={handleGoBack}
        onSelectCommit={selectCommit}
        t={t}
        locale={locale()}
      />

      <Dialog
        open={showModalCommitDetails()}
        title={t('commits').details}
        icon="fa-solid fa-code-commit"
        iconColor="text-purple-600 dark:text-purple-300"
        onClose={() => setModalCommitDetails(false)}
        panelClass="-translate-y-2"
        bodyClass="p-0 h-full" width="calc(100vw - 40px)" height="calc(100vh - 150px)">
        <CommitDetailsModal
          commit={selectedCommit()}
          repo={props.repo}
          branch={selectedBranch() || ""}
          openParent={true}
          openProfile={true}
          selectCommit={selectCommit}
        />
      </Dialog>
    </div>
  );
}
