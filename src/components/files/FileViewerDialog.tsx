import { batch, createEffect, createMemo, createSignal, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { FileViewerContainer } from "./FileViewerContainer";
import { useApp } from "../../context/AppContext";
import { Repo } from "../../models/Repo.model";
import { Commit } from "../../models/Commit.model";
import {
  getBranchFileContent, getBranchFileMetadata, getBranchFilePage, getLastCommitForPath, getPathHistory,
  loadGitImage, loadLocalImage,
} from "../../services/gitService";
import { UNSUPPORTED_EXTENSIONS, isAudioFile } from "../../utils/file";

type Props = {
  path: string | null;
  repo: Repo;
  branch: string;
  onClose: () => void;
  onSelectCommit: (hash: string) => void;
};

export function FileViewerDialog(props: Props) {
  const { t, locale } = useApp();

  const [fileContent, setFileContent] = createSignal<string | null>(null);
  const [fileLoading, setFileLoading] = createSignal(false);
  const [fileError, setFileError] = createSignal(false);
  const [isImage, setIsImage] = createSignal(false);
  const [isAudio, setIsAudio] = createSignal(false);
  const [isBinary, setIsBinary] = createSignal(false);
  const [previewLimited, setPreviewLimited] = createSignal(false);
  const [nextLine, setNextLine] = createSignal<number | null>(null);
  const [isLoadingMore, setIsLoadingMore] = createSignal(false);
  const [fileMeta, setFileMeta] = createSignal<{ size: number; lines: number | null } | null>(null);
  const [lastCommit, setLastCommit] = createSignal<Commit | null>(null);
  const [lastCommitLoading, setLastCommitLoading] = createSignal(false);
  const [showHistory, setShowHistory] = createSignal(false);
  const [pathHistory, setPathHistory] = createSignal<Commit[] | null>(null);
  const [isEditing, setIsEditing] = createSignal(false);
  const [editorDirty, setEditorDirty] = createSignal(false);
  const [isComparing, setIsComparing] = createSignal(false);

  let fileRequest = 0;
  let historyRequest = 0;

  const isCurrentBranch = createMemo(() => !!props.branch && props.branch === props.repo.activeBranch);
  const isWorktree = isCurrentBranch;
  const branchOptions = createMemo(() => (props.repo.branches ?? []).map((branch) => branch.name));

  const confirmLeaveEditor = () =>
    !isEditing() || !editorDirty() || window.confirm(t("file").discard_changes_confirm);

  const loadLastCommit = async (path: string, request: number) => {
    setLastCommitLoading(true);
    setLastCommit(null);
    try {
      const commit = await getLastCommitForPath(props.repo.path, props.branch, path);
      if (request === fileRequest) setLastCommit(commit);
    } catch {
      if (request === fileRequest) setLastCommit(null);
    } finally {
      if (request === fileRequest) setLastCommitLoading(false);
    }
  };

  const loadFile = async (path: string) => {
    const request = ++fileRequest;
    const repoPath = props.repo.path;
    const branch = props.branch;
    const worktree = isWorktree();

    batch(() => {
      setFileContent(null);
      setFileLoading(true);
      setFileError(false);
      setIsImage(false);
      setIsAudio(false);
      setIsBinary(false);
      setPreviewLimited(false);
      setNextLine(null);
      setIsLoadingMore(false);
      setFileMeta(null);
    });
    void loadLastCommit(path, request);

    const extension = path.substring(path.lastIndexOf(".")).toLowerCase();
    try {
      // Áudio: data URL (disco ou branch) para o player embutido.
      if (isAudioFile(path)) {
        setIsAudio(true);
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

      // Formatos sem pré-visualização: só os dados do arquivo.
      if (UNSUPPORTED_EXTENSIONS.includes(extension)) {
        const data = await getBranchFileMetadata(repoPath, branch, path, worktree);
        if (request !== fileRequest) return;
        batch(() => {
          setIsBinary(data.isBinary);
          setPreviewLimited(!data.isPreviewable);
          setFileMeta({ size: data.size, lines: null });
          setFileContent("");
        });
        return;
      }

      // Texto e imagens.
      const data = await getBranchFileContent(repoPath, branch, path, worktree);
      if (request !== fileRequest) return;
      batch(() => {
        setIsImage(data.isImage);
        setIsBinary(data.isBinary);
        setPreviewLimited(!data.isPreviewable);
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

  const loadMore = async () => {
    const path = props.path;
    const startLine = nextLine();
    if (!path || startLine === null || isLoadingMore() || previewLimited()) return;
    const request = fileRequest;
    setIsLoadingMore(true);
    try {
      const data = await getBranchFilePage(props.repo.path, props.branch, path, startLine, isWorktree());
      if (request !== fileRequest) return;
      setFileContent((previous) => `${previous || ""}${data.content}`);
      setNextLine(data.nextLine ?? (data.truncated ? startLine + (data.lineCount || 0) : null));
      setFileMeta((previous) => (previous ? { ...previous, lines: (previous.lines || 0) + (data.lineCount || 0) } : previous));
    } catch (error) {
      console.error("Erro ao carregar a próxima página do arquivo:", error);
    } finally {
      if (request === fileRequest) setIsLoadingMore(false);
    }
  };

  // Arquivo novo (ou outra branch): volta para a visualização e carrega.
  createEffect(on(() => [props.path, props.branch, props.repo.path] as const, ([path]) => {
    batch(() => {
      setShowHistory(false);
      setPathHistory(null);
      setIsEditing(false);
      setEditorDirty(false);
      setIsComparing(false);
    });
    if (path) void loadFile(path);
    else fileRequest++;
  }));

  // Histórico do arquivo: carrega quando o botão é ligado.
  createEffect(on(() => [showHistory(), props.path] as const, ([show, path]) => {
    if (!show || !path) return;
    const request = ++historyRequest;
    setPathHistory(null);
    getPathHistory(props.repo.path, props.branch, path)
      .then((history) => { if (request === historyRequest) setPathHistory(history); })
      .catch(() => { if (request === historyRequest) setPathHistory([]); });
  }));

  const close = () => {
    if (!confirmLeaveEditor()) return;
    props.onClose();
  };

  return (
    <Show when={props.path}>
      {(path) => (
        <Dialog
          open={true}
          onClose={close}
          title={path().split("/").pop()}
          icon="fa-solid fa-file-code"
          iconColor="text-cyan-600 dark:text-cyan-300"
          width="calc(100% - 30px)"
          bodyClass="p-2"
        >
          <FileViewerContainer
            repoName={props.repo.name}
            repoPath={props.repo.path}
            selectedBranch={props.branch}
            activeBranch={props.repo.activeBranch}
            branchOptions={branchOptions()}
            isCurrentBranch={isCurrentBranch()}
            isWorktree={isWorktree()}
            selectedFilePath={[path()]}
            isDirectory={false}
            directoryEntries={[]}
            directoryLoading={false}
            directoryError={false}
            readme={null}
            loadReadmeImage={async () => ""}
            onReadmeLink={() => {}}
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
            previewLimited={previewLimited()}
            hasMoreContent={nextLine() !== null}
            isLoadingMore={isLoadingMore()}
            onLoadMore={loadMore}
            showHistory={showHistory()}
            setShowHistory={(show) => {
              if (show && !confirmLeaveEditor()) return;
              if (show) setIsEditing(false);
              setShowHistory(show);
            }}
            isEditing={isEditing()}
            setIsEditing={(value) => {
              if (!value && !confirmLeaveEditor()) return;
              setIsEditing(value);
              if (!value) {
                setEditorDirty(false);
                // O que foi salvo no editor passa a ser o conteúdo exibido.
                if (isWorktree()) void loadFile(path());
              }
            }}
            onEditorDirtyChange={setEditorDirty}
            isComparing={isComparing()}
            setIsComparing={setIsComparing}
            onFileClick={() => {}}
            onGoBack={() => {}}
            onSelectCommit={props.onSelectCommit}
            t={t}
            locale={locale()}
          />
        </Dialog>
      )}
    </Show>
  );
}
