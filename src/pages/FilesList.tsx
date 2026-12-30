import { createSignal, createEffect, createMemo, on, onCleanup, onMount, batch, Show } from "solid-js";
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
import ContextMenu, { type ContextMenuItem } from "../components/ui/ContextMenu";
import ConfirmModal from "../components/ui/ConfirmModal";
import { copyWorktreeEntries, deleteWorktreeEntries, moveWorktreeEntries, renameWorktreeEntry } from "../services/fileOpsService";
import { openFileManager } from "../services/openService";
import { notify } from "../utils/notifications";
import { onUiRequest } from "../services/commandPalette";

/** Arquivos copiados/recortados pelo menu de contexto (fica valendo ao trocar de tela). */
const [fileClipboard, setFileClipboard] = createSignal<{ repo: string; paths: string[]; mode: "copy" | "cut" } | null>(null);
type TreeTarget = { path: string; isFolder: boolean };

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
  onSearchHistory?: (options: { query: string; caseSensitive: boolean; regex: boolean }) => void;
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

  // Pedidos vindos da paleta de comandos.
  onUiRequest("search-code", repoPath, openSearch);
  onUiRequest("open-file", repoPath, ({ path }) => {
    if (!confirmLeaveEditor()) return;
    batch(() => {
      setShowHistory(false);
      setReveal(null);
    });
    void openFile(path);
  });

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

  // ---- Menu de contexto da árvore (só na branch atual) -------------------
  const [treeMenu, setTreeMenu] = createSignal<{ x: number; y: number; target: TreeTarget } | null>(null);
  const [pendingDelete, setPendingDelete] = createSignal<TreeTarget | null>(null);
  const [fileOpBusy, setFileOpBusy] = createSignal(false);
  /** Item com o nome em edição na árvore (F2 / Renomear). */
  const [renamingPath, setRenamingPath] = createSignal<string | null>(null);

  const fm = () => t("file_menu");
  const clipboardPaths = () => {
    const clip = fileClipboard();
    return clip && clip.repo === props.repo.path ? clip.paths : [];
  };
  const clipboardMode = () => fileClipboard()?.mode ?? "copy";
  const cutPaths = () => (clipboardMode() === "cut" ? clipboardPaths() : []);
  const isInside = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

  /** Mensagens do backend ("exists:<nome>", "invalid_name") em texto da tela. */
  const fileOpError = (error: unknown) => {
    const message = String(error);
    if (message.startsWith("exists:")) return fm().exists.replace("{{name}}", message.slice("exists:".length));
    if (message === "invalid_name") return fm().invalid_name;
    return message;
  };

  /** O item aberto (ou a pasta dele) mudou de lugar/nome: reabre no caminho novo. */
  const relocateOpen = (oldPath: string, newPath: string) => {
    const open = currentPath();
    if (!open || !isInside(open, oldPath)) return;
    const next = newPath + open.slice(oldPath.length);
    if (selectedIsDir()) openDirectory(next);
    else void openFile(next);
  };

  /** Mexer no arquivo em edição: confirma descartar a edição antes. */
  const canTouch = (paths: string[]) => {
    const open = currentPath();
    const affectsOpen = !!open && paths.some((path) => isInside(open, path));
    if (!affectsOpen || !isEditing()) return true;
    if (!confirmLeaveEditor()) return false;
    setIsEditing(false);
    setEditorDirty(false);
    return true;
  };
  const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
  const targetDirOf = (target: TreeTarget) => (target.isFolder ? target.path : parentOf(target.path));
  const nameOf = (path: string) => path.split("/").pop() || props.repo.name;
  const filesInside = (path: string) => branchFiles().filter((file) => file.startsWith(`${path}/`)).length;

  /** Caminho completo no disco, com o separador do sistema. */
  const absolutePath = (path: string) => {
    const root = props.repo.path.replace(/[\\/]+$/, "");
    const separator = root.includes("\\") ? "\\" : "/";
    return path ? `${root}${separator}${path.split("/").join(separator)}` : root;
  };

  const refreshAfterFileOps = async () => {
    await loadTree(props.repo.path, selectedBranch(), true);
    if (selectedIsDir()) openDirectory(currentPath(), true);
  };

  const copyToClipboard = (target: TreeTarget) => {
    if (!target.path) return;
    setFileClipboard({ repo: props.repo.path, paths: [target.path], mode: "copy" });
    notify.info(fm().title, fm().copied.replace("{{name}}", nameOf(target.path)));
  };

  const cutToClipboard = (target: TreeTarget) => {
    if (!target.path) return;
    setFileClipboard({ repo: props.repo.path, paths: [target.path], mode: "cut" });
    notify.info(fm().title, fm().cut_done.replace("{{name}}", nameOf(target.path)));
  };

  const pasteInto = async (target: TreeTarget) => {
    const sources = clipboardPaths();
    if (!sources.length || fileOpBusy()) return;
    setFileOpBusy(true);
    try {
      // Colar uma pasta nela mesma (ou dentro dela) vira "colar ao lado", como no VS Code.
      let targetDir = targetDirOf(target);
      for (const source of sources) {
        if (targetDir === source || targetDir.startsWith(`${source}/`)) targetDir = parentOf(source);
      }
      if (clipboardMode() === "cut") {
        if (!canTouch(sources)) return;
        const moved = await moveWorktreeEntries(props.repo.path, sources, targetDir);
        setFileClipboard(null);
        const changed = moved.filter((path, index) => path !== sources[index]);
        if (changed.length) {
          notify.success(fm().title, changed.length === 1
            ? fm().moved_one.replace("{{name}}", nameOf(changed[0]))
            : fm().moved_other.replace("{{count}}", String(changed.length)));
        }
        sources.forEach((source, index) => relocateOpen(source, moved[index]));
        await refreshAfterFileOps();
        return;
      }
      const created = await copyWorktreeEntries(props.repo.path, sources, targetDir, fm().copy_suffix);
      notify.success(fm().title, created.length === 1
        ? fm().pasted_one.replace("{{name}}", nameOf(created[0]))
        : fm().pasted_other.replace("{{count}}", String(created.length)));
      await refreshAfterFileOps();
    } catch (error) {
      notify.error(fm().paste, fileOpError(error));
    } finally {
      setFileOpBusy(false);
    }
  };

  const confirmDelete = async () => {
    const target = pendingDelete();
    setPendingDelete(null);
    if (!target?.path || fileOpBusy()) return;
    if (!confirmLeaveEditor()) return;
    setFileOpBusy(true);
    try {
      await deleteWorktreeEntries(props.repo.path, [target.path]);
      notify.success(fm().title, fm().deleted.replace("{{name}}", nameOf(target.path)));
      // Tira da "área de transferência" o que foi apagado.
      const clip = fileClipboard();
      if (clip) {
        const remaining = clip.paths.filter((path) => path !== target.path && !path.startsWith(`${target.path}/`));
        setFileClipboard(remaining.length ? { ...clip, paths: remaining } : null);
      }
      // O item aberto foi apagado: volta para a pasta de cima.
      const open = currentPath();
      if (open === target.path || open.startsWith(`${target.path}/`)) {
        setIsEditing(false);
        setEditorDirty(false);
        openDirectory(parentOf(target.path));
      }
      await refreshAfterFileOps();
    } catch (error) {
      notify.error(fm().delete, String(error));
    } finally {
      setFileOpBusy(false);
    }
  };

  const INVALID_NAME = /[<>:"/\\|?*\u0000-\u001f]/;

  const startRename = (target: TreeTarget) => {
    if (!target.path || fileOpBusy()) return;
    setTreeMenu(null);
    setRenamingPath(target.path);
  };

  const submitRename = async (path: string, rawName: string) => {
    setRenamingPath(null);
    const name = rawName.trim();
    if (!name || name === nameOf(path)) return;
    if (INVALID_NAME.test(name) || name === "." || name === ".." || name.endsWith(".")) {
      notify.error(fm().rename, fm().invalid_name);
      return;
    }
    if (!canTouch([path])) return;
    setFileOpBusy(true);
    try {
      const renamed = await renameWorktreeEntry(props.repo.path, path, name);
      const clip = fileClipboard();
      if (clip) setFileClipboard({ ...clip, paths: clip.paths.map((item) => (isInside(item, path) ? renamed + item.slice(path.length) : item)) });
      relocateOpen(path, renamed);
      await refreshAfterFileOps();
    } catch (error) {
      notify.error(fm().rename, fileOpError(error));
    } finally {
      setFileOpBusy(false);
    }
  };

  const copyPath = async (target: TreeTarget, relative: boolean) => {
    try {
      await navigator.clipboard.writeText(relative ? target.path || "." : absolutePath(target.path));
      notify.info(fm().title, fm().path_copied);
    } catch (error) {
      notify.error(fm().title, String(error));
    }
  };

  const treeMenuItems = (target: TreeTarget): ContextMenuItem[] => {
    const isRoot = !target.path;
    const pasteHere = clipboardPaths().length > 0;
    const items: ContextMenuItem[] = [];
    if (!isRoot) {
      items.push({ label: fm().cut, icon: "fa-solid fa-scissors", shortcut: "Ctrl+X", action: () => cutToClipboard(target) });
      items.push({ label: fm().copy, icon: "fa-regular fa-copy", shortcut: "Ctrl+C", action: () => copyToClipboard(target) });
    }
    const pasteName = pasteHere && clipboardPaths().length === 1 ? nameOf(clipboardPaths()[0]) : "";
    items.push({
      label: pasteName
        ? (clipboardMode() === "cut" ? fm().move_here_named : fm().paste_named).replace("{{name}}", pasteName)
        : fm().paste,
      icon: clipboardMode() === "cut" && pasteHere ? "fa-solid fa-file-import" : "fa-regular fa-paste",
      shortcut: "Ctrl+V",
      disabled: !pasteHere || fileOpBusy(),
      hr: true,
      action: () => void pasteInto(target),
    });
    items.push({
      label: fm().copy_path,
      icon: "fa-solid fa-link",
      children: [
        { label: fm().path_full, icon: "fa-solid fa-hard-drive", action: () => void copyPath(target, false) },
        { label: fm().path_relative, icon: "fa-solid fa-route", disabled: isRoot, action: () => void copyPath(target, true) },
      ],
    });
    items.push({
      label: fm().reveal,
      icon: "fa-regular fa-folder-open",
      hr: !isRoot,
      action: () => void openFileManager(absolutePath(targetDirOf(target))).catch((error) => notify.error(fm().reveal, String(error))),
    });
    if (!isRoot) {
      items.push({ label: fm().rename, icon: "fa-solid fa-i-cursor", shortcut: "F2", disabled: fileOpBusy(), action: () => startRename(target) });
      items.push({ label: fm().delete, icon: "fa-regular fa-trash-can", shortcut: "Delete", danger: true, disabled: fileOpBusy(), action: () => setPendingDelete(target) });
    }
    return items;
  };

  /** Atalhos com a árvore em foco: Ctrl+C, Ctrl+V e Delete (só na branch atual). */
  const onTreeKeyDown = (event: KeyboardEvent) => {
    if (!isWorktree() || renamingPath()) return;
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    const target: TreeTarget = { path: currentPath(), isFolder: selectedIsDir() };
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === "c" && target.path) {
      event.preventDefault();
      copyToClipboard(target);
    } else if (ctrl && event.key.toLowerCase() === "x" && target.path) {
      event.preventDefault();
      cutToClipboard(target);
    } else if (event.key === "F2" && target.path) {
      event.preventDefault();
      startRename(target);
    } else if (event.key === "Escape" && clipboardMode() === "cut" && clipboardPaths().length) {
      setFileClipboard(null);
    } else if (ctrl && event.key.toLowerCase() === "v") {
      event.preventDefault();
      void pasteInto(target);
    } else if (event.key === "Delete" && target.path) {
      event.preventDefault();
      setPendingDelete(target);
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
        onTreeContextMenu={isWorktree()
          ? (event, target) => setTreeMenu({ x: event.clientX, y: event.clientY, target })
          : undefined}
        onTreeKeyDown={onTreeKeyDown}
        contextPath={treeMenu()?.target.path ?? null}
        cutPaths={isWorktree() ? cutPaths() : []}
        renamingPath={isWorktree() ? renamingPath() : null}
        onRename={(path, name) => void submitRename(path, name)}
        onRenameCancel={() => setRenamingPath(null)}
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
            onSearchHistory={(options) => confirmLeaveEditor() && props.onSearchHistory?.(options)}
            onFilesChanged={(paths) => {
              // Recarrega o arquivo aberto se a substituição mexeu nele.
              const path = currentPath();
              if (path && !selectedIsDir() && !isEditing() && paths.includes(path)) void openFile(path);
              void loadTree(props.repo.path, selectedBranch(), true);
            }}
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

      <Show when={treeMenu()} keyed>
        {(menu) => (
          <ContextMenu
            name={menu.target.path ? nameOf(menu.target.path) : props.repo.name}
            position={{ x: menu.x, y: menu.y }}
            items={treeMenuItems(menu.target)}
            onClose={() => setTreeMenu(null)}
          />
        )}
      </Show>

      <ConfirmModal
        isOpen={pendingDelete() !== null}
        title={fm().delete_title}
        message={(() => {
          const target = pendingDelete();
          if (!target) return "";
          const name = nameOf(target.path);
          return target.isFolder
            ? fm().delete_folder_message.replace("{{name}}", name).replace("{{count}}", String(filesInside(target.path)))
            : fm().delete_file_message.replace("{{name}}", name);
        })()}
        confirmText={fm().delete}
        isDanger
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
