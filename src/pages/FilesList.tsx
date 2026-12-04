import { createSignal, createEffect, createMemo, on, onCleanup, batch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { Repo } from "../models/Repo.model";
import { Commit } from "../models/Commit.model";
import { useApp } from "../context/AppContext";
import Dialog from "../components/ui/Dialog";
import { CommitDetailsModal } from "../components/commits/CommitDetailsModal";
import {
  listBranchFiles, getBranchFileContent, getBranchFilePage, getLastCommitForPath,
  listDirectoryQuick, streamDirectoryCommits, getPathHistory, getCommitDetails, getBranchFileMetadata,
  loadGitImage, cancelDirectoryCommits,
} from "../services/gitService";
import { FileSidebar } from "../components/files/FileSidebar";
import { FileViewerContainer, type DirectoryEntry, type ReadmeState } from "../components/files/FileViewerContainer";
import { UNSUPPORTED_EXTENSIONS } from "../utils/file";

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
  const [branchFiles, setBranchFiles] = createSignal<{ path: string; status: string }[]>([]);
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

  const { t, locale } = useApp();

  // Cada tipo de carregamento tem seu contador: respostas de uma pasta/arquivo
  // que o usuário já deixou para trás são descartadas.
  let treeRequest = 0;
  let directoryRequest = 0;
  let fileRequest = 0;
  let lastCommitRequest = 0;

  const isCurrentBranch = () => !!selectedBranch() && selectedBranch() === props.repo.activeBranch;
  const currentPath = () => selectedFilePath()[0] ?? "";

  const confirmLeaveEditor = () =>
    !isEditing() || !editorDirty() || window.confirm(t("file").discard_changes_confirm);

  const resetFileState = () => {
    fileRequest++;
    batch(() => {
      setFileContent(null);
      setFileLoading(false);
      setFileError(false);
      setIsImage(false);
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
  createEffect(on(() => props.repo.path, () => {
    setSelectedBranch(props.branch || props.repo.activeBranch || "");
  }));

  createEffect(() => {
    const actualPath = selectedFilePath()[0];
    if (showHistory() && actualPath !== undefined) void loadPathHistory(actualPath);
  });

  // Branch (ou repositório) nova: árvore e raiz carregam em paralelo, sem bloquear a tela.
  createEffect(on([selectedBranch, () => props.repo.path], ([branch, repoPath]) => {
    if (!branch || !repoPath) return;
    setShowHistory(false);
    void loadTree(repoPath, branch);
    openDirectory("");
  }));

  const loadTree = async (repoPath: string, branch: string) => {
    const request = ++treeRequest;
    setTreeLoading(true);
    setBranchFiles([]);
    try {
      const files: string[] = await listBranchFiles(repoPath, branch);
      if (request !== treeRequest) return;
      setBranchFiles(files.map((path) => ({ path, status: "A" })));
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

  const openDirectory = (path: string) => {
    const request = ++directoryRequest;
    const repoPath = props.repo.path;
    const branch = selectedBranch();

    resetFileState();
    pendingCommits = new Map();
    batch(() => {
      setSelectedFilePath([path]);
      setSelectedIsDir(true);
      setDirectory({ entries: [], loading: true, error: false });
      setReadme(null);
    });
    void loadLastCommit(path);

    void (async () => {
      try {
        const quick = await listDirectoryQuick(repoPath, branch, path);
        if (request !== directoryRequest) return;
        setDirectory({
          entries: quick.map((entry) => ({
            ...entry,
            lastCommit: entry.lastCommit ?? null,
            commitLoaded: !!entry.lastCommit,
          })),
          loading: false,
          error: false,
        });

        const readmeEntry = findReadme(directory.entries);
        if (readmeEntry) void loadReadme(request, repoPath, branch, readmeEntry.path, path);

        if (quick.length > 0 && !quick.every((entry) => entry.lastCommit)) {
          await streamDirectoryCommits(repoPath, branch, path, (update) => {
            if (request !== directoryRequest) return;
            pendingCommits.set(update.path, update.lastCommit);
            if (flushHandle === undefined) flushHandle = requestAnimationFrame(flushCommits);
          });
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

  const loadReadme = async (request: number, repoPath: string, branch: string, readmePath: string, folder: string) => {
    setReadme({ path: readmePath, folder, content: null, loading: true });
    try {
      const data = await getBranchFileContent(repoPath, branch, readmePath);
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

    batch(() => {
      setSelectedFilePath([path]);
      setSelectedIsDir(false);
      setReadme(null);
      setFileLoading(true);
    });
    void loadLastCommit(path);

    const extension = path.substring(path.lastIndexOf(".")).toLowerCase();
    try {
      if (UNSUPPORTED_EXTENSIONS.includes(extension)) {
        const data = await getBranchFileMetadata(repoPath, branch, path);
        if (request !== fileRequest) return;
        batch(() => {
          setIsBinary(data.isBinary);
          setIsPreviewLimited(!data.isPreviewable);
          setFileMeta({ size: data.size, lines: null });
          setFileContent("");
        });
        return;
      }

      const data = await getBranchFileContent(repoPath, branch, path);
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
    if (path === "") setShowHistory(false);
    if (isFile) void openFile(path);
    else openDirectory(path);
  };

  /** Link relativo vindo de um README: pode ser arquivo ou pasta. */
  const handleRepoLink = (path: string) => {
    const isFile = branchFiles().some((file) => file.path === path);
    handleFileClick(path, isFile);
  };

  const loadMoreFileContent = async () => {
    const path = currentPath();
    const branch = selectedBranch();
    const startLine = nextLine();
    if (!path || !branch || startLine === null || isLoadingMore() || isPreviewLimited()) return;

    setIsLoadingMore(true);
    try {
      const data = await getBranchFilePage(props.repo.path, branch, path, startLine);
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
    if (!term) return branchFiles();
    return branchFiles().filter((file) => file.path.toLowerCase().includes(term));
  });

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
        t={t}
      />

      <FileViewerContainer
        repoName={props.repo.name}
        repoPath={props.repo.path}
        selectedBranch={selectedBranch()}
        activeBranch={props.repo.activeBranch}
        branchOptions={branchOptions()}
        isCurrentBranch={isCurrentBranch()}
        selectedFilePath={selectedFilePath()}
        isDirectory={selectedIsDir()}
        directoryEntries={directory.entries}
        directoryLoading={directory.loading}
        directoryError={directory.error}
        readme={readme()}
        loadReadmeImage={(path) => loadGitImage(props.repo.path, selectedBranch(), path)}
        onReadmeLink={handleRepoLink}
        fileContent={fileContent()}
        fileLoading={fileLoading()}
        fileError={fileError()}
        pathHistory={pathHistory()}
        lastCommit={lastCommit()}
        lastCommitLoading={lastCommitLoading()}
        fileMeta={fileMeta()}
        isImage={isImage()}
        isBinary={isBinary()}
        previewLimited={isPreviewLimited()}
        hasMoreContent={nextLine() !== null}
        isLoadingMore={isLoadingMore()}
        onLoadMore={loadMoreFileContent}
        showHistory={showHistory()}
        setShowHistory={setShowHistory}
        isEditing={isEditing()}
        setIsEditing={(value) => {
          if (!value && !confirmLeaveEditor()) return;
          setIsEditing(value);
          if (!value) setEditorDirty(false);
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
