import { Show, For, Switch, Match, createMemo, createSignal, createEffect, on } from "solid-js";
import { Commit, FileEntry } from "../../models/Commit.model";
import { Breadcrumb } from "../ui/Breadcrumb";
import { getGravatarUrl } from "../../services/gravatarService";
import CommitMessage from "../ui/CommitMessage";
import { formatRelativeDate } from "../../utils/date";
import FileIcon, { CLAUDE_FOLDER, claudeIcon } from "../ui/FileIcon";
import { canOpenInDefaultApp, formatSize } from "../../utils/file";
import CodePreviewer from "../ui/CodePreviewer";
import AudioPlayer from "../ui/AudioPlayer";
import MarkdownViewer from "../ui/MarkdownViewer";
import { openInDefaultApp, openVsCode } from "../../services/openService";
import { notify } from "../../utils/notifications";
import { FileEditPanel } from "./FileEditPanel";
import { BranchComparePanel } from "./BranchComparePanel";
import vsCodeIcon from "../../assets/vscode.png";
import { blameFile, type BlameResult } from "../../services/historyService";

/** Item da pasta. `commitLoaded` fica false enquanto o último commit ainda está chegando. */
export type DirectoryEntry = Omit<FileEntry, "lastCommit"> & {
  lastCommit: Commit | null;
  commitLoaded: boolean;
};

/** Linha a mostrar e destacar (vinda de um resultado da pesquisa no conteúdo). */
export type RevealTarget = {
  path: string;
  line: number;
  pattern: RegExp | null;
  nonce: number;
};

export type ReadmeState = {
  path: string;
  folder: string;
  content: string | null;
  loading: boolean;
};

interface FileViewerContainerProps {
  repoName: string;
  repoPath: string;
  selectedBranch: string;
  activeBranch?: string;
  branchOptions: string[];
  isCurrentBranch: boolean;
  isWorktree?: boolean;
  getChangeStatus?: (path: string, isDir: boolean) => string | undefined;
  selectedFilePath: string[];
  isDirectory: boolean;
  directoryEntries: DirectoryEntry[];
  directoryLoading: boolean;
  directoryError: boolean;
  readme: ReadmeState | null;
  loadReadmeImage: (path: string) => Promise<string>;
  onReadmeLink: (path: string) => void;
  fileContent: string | null;
  fileLoading: boolean;
  fileError: boolean;
  pathHistory: Commit[] | null;
  lastCommit: Commit | null;
  lastCommitLoading: boolean;
  fileMeta: { size: number; lines: number | null } | null;
  isImage: boolean;
  /** Arquivo de áudio: `fileContent` traz o data URL para o player. */
  isAudio?: boolean;
  isBinary: boolean;
  previewLimited: boolean;
  hasMoreContent: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  reveal?: RevealTarget | null;
  showHistory: boolean;
  setShowHistory: (show: boolean) => void;
  isEditing: boolean;
  setIsEditing: (editing: boolean) => void;
  onEditorDirtyChange: (dirty: boolean) => void;
  isComparing: boolean;
  setIsComparing: (comparing: boolean) => void;
  onFileClick: (path: string, isFile: boolean) => void;
  onGoBack: (currentPath: string) => void;
  onSelectCommit: (hash: string) => void;
  t: any;
  locale: any;
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

const CHANGE_BADGES: Record<string, { letter: string; class: string }> = {
  modified: { letter: "M", class: "bg-yellow-400 text-gray-900" },
  added: { letter: "A", class: "bg-green-600 text-white" },
  untracked: { letter: "U", class: "bg-green-600 text-white" },
  renamed: { letter: "R", class: "bg-blue-600 text-white" },
  copied: { letter: "C", class: "bg-purple-600 text-white" },
  conflicted: { letter: "!", class: "bg-orange-600 text-white" },
};

/** Marcador de alteração local: letra para arquivo, ponto para pasta com algo alterado dentro. */
function ChangeBadge(props: { status: string; title: string }) {
  const badge = () => CHANGE_BADGES[props.status] ?? { letter: "M", class: "bg-yellow-400 text-gray-900" };
  return (
    <Show when={props.status !== "changed"} fallback={
      <span class="h-2 w-2 shrink-0 rounded-full bg-yellow-400" title={props.title} />
    }>
      <span class={`shrink-0 rounded px-1 text-[11px] font-semibold leading-4 ${badge().class}`} title={props.status}>
        {badge().letter}
      </span>
    </Show>
  );
}

function SkeletonBar(props: { class?: string }) {
  return <span class={`block h-3 rounded bg-gray-300/70 dark:bg-gray-700/70 animate-pulse ${props.class ?? ""}`} />;
}

export function FileViewerContainer(props: FileViewerContainerProps) {
  const currentPath = () => props.selectedFilePath[0] ?? "";
  const fileName = () => currentPath() || "file.txt";
  const isTextFile = () => !props.isImage && !props.isAudio && !props.isBinary && !props.previewLimited;
  const showFileView = () => !props.isDirectory && !props.showHistory;
  const canEdit = () => showFileView() && props.isCurrentBranch && isTextFile() && !props.fileLoading && !props.fileError;
  const canCompare = () =>
    showFileView() && !props.isCurrentBranch && !props.fileLoading && props.branchOptions.some((name) => name !== props.selectedBranch);
  const readmeIsText = createMemo(() => /\.txt$/i.test(props.readme?.path ?? ""));
  const [markdownMode, setMarkdownMode] = createSignal<"preview" | "code">("preview");
  const isMarkdown = () => /\.(md|markdown|mdown|mkd)$/i.test(currentPath());
  const showMarkdownToggle = () => isMarkdown() && isTextFile() && !props.fileLoading && !props.fileError;
  const showMarkdownPreview = () => showMarkdownToggle() && markdownMode() === "preview";
  const currentFolder = () => currentPath().split("/").slice(0, -1).join("/");
  const activeReveal = () => (props.reveal && props.reveal.path === currentPath() ? props.reveal : null);

  // Resultado da pesquisa num Markdown: mostra o código para poder ir até a linha.
  createEffect(on(() => activeReveal()?.nonce, (nonce) => {
    if (nonce && isMarkdown()) setMarkdownMode("code");
  }));

  // Autoria por linha (git blame)
  const BLAME_KEY = "file-viewer-blame";
  const readBlamePreference = () => {
    try { return localStorage.getItem(BLAME_KEY) === "1"; } catch { return false; }
  };
  const [blameOn, setBlameOn] = createSignal(readBlamePreference());
  const [blame, setBlame] = createSignal<BlameResult | null>(null);
  const [blameLoading, setBlameLoading] = createSignal(false);
  const [blameError, setBlameError] = createSignal<string | null>(null);
  let blameRequest = 0;
  let blamedContent = "";
  let blamedKey = "";

  const canBlame = () => showFileView() && isTextFile() && !props.isEditing && !props.isComparing
    && !props.fileLoading && !props.fileError && !!props.fileContent && (!isMarkdown() || markdownMode() === "code");

  const toggleBlame = () => {
    const next = !blameOn();
    setBlameOn(next);
    try { localStorage.setItem(BLAME_KEY, next ? "1" : "0"); } catch { /* armazenamento indisponível */ }
  };

  const loadBlame = async () => {
    const id = ++blameRequest;
    setBlameLoading(true);
    setBlameError(null);
    try {
      const result = await blameFile(props.repoPath, props.selectedBranch, !!props.isWorktree, currentPath());
      if (id === blameRequest) setBlame(result);
    } catch (error) {
      if (id !== blameRequest) return;
      setBlame(null);
      setBlameError(String(error));
    } finally {
      if (id === blameRequest) setBlameLoading(false);
    }
  };

  createEffect(on(
    [blameOn, canBlame, currentPath, () => props.selectedBranch, () => props.isWorktree, () => props.fileContent],
    ([enabled, allowed, path, branch, worktree, content]) => {
      if (!enabled || !allowed || !path) {
        blameRequest++;
        if (!enabled || !path) { setBlame(null); blamedContent = ""; blamedKey = ""; }
        setBlameLoading(false);
        return;
      }
      // "Carregar mais" só acrescenta linhas: a autoria do arquivo inteiro já veio.
      const key = `${worktree ? "wt" : branch}:${path}`;
      const text = content ?? "";
      if (key === blamedKey && blame() && blamedContent && text.startsWith(blamedContent)) {
        blamedContent = text;
        return;
      }
      if (key !== blamedKey) setBlame(null);
      blamedKey = key;
      blamedContent = text;
      void loadBlame();
    },
  ));

  const getLocalFilePath = () =>
    `${props.repoPath.replace(/[\\/]+$/, "")}/${currentPath().replace(/^[\\/]+/, "")}`;

  // Binários (PDF, Word, vídeo, áudio, imagem) abrem no programa do sistema. O arquivo
  // aberto é o do disco, então só vale para a branch atual.
  const useDefaultApp = () => props.isCurrentBranch && (props.isBinary || props.isAudio || props.isImage) && canOpenInDefaultApp(currentPath());

  const handleOpenDefaultApp = async () => {
    try {
      await openInDefaultApp(props.repoPath, currentPath());
    } catch (error) {
      notify.error(props.t('error').error, String(error));
    }
  };

  const handleOpenInVsCode = async () => {
    try {
      await openVsCode(getLocalFilePath());
    } catch (error) {
      notify.error(props.t('error').error, String(error));
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(props.fileContent || "");
      notify.success(props.t('file').copy_code, props.t('file').code_copied);
    } catch (error) {
      notify.error(props.t('error').error, String(error));
    }
  };

  const toolbarButton = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-blue-600 dark:hover:text-blue-400 transition-colors";

  return (
    <div class="flex-1 flex flex-col overflow-hidden pt-2 pb-2 pr-2 height-container min-w-0">
      <div class="flex-1 flex flex-col container-branch-list overflow-auto">
        {/* Cabeçalho: caminho + ações */}
        <div class="flex items-center gap-2 pr-1">
          <div class="min-w-0 flex-1">
          <Show when={currentPath()} fallback={
            <div class="flex items-center gap-2 px-2 py-1 text-sm font-semibold text-gray-700 dark:text-gray-200">
              <i class="fa-solid fa-book text-gray-400"></i>{props.repoName}
            </div>
          }>
            <Breadcrumb
              path={currentPath()}
              repoName={props.repoName}
              onNavigate={(path) => props.onFileClick(path, false)}
            />
          </Show>
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            <Show when={props.isWorktree}>
              <span
                class="mr-1 inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300"
                title={props.t('file').working_tree_hint}
              >
                <i class="fa-solid fa-laptop-code"></i>{props.t('file').working_tree}
              </span>
            </Show>
            <Show when={canEdit() && !props.isEditing}>
              <button class={toolbarButton} onClick={() => { props.setIsComparing(false); props.setIsEditing(true); }}
                title={props.t('file').edit_hint} aria-label={props.t('file').edit_hint}>
                <i class="fa-solid fa-pen"></i>
              </button>
            </Show>
            <Show when={canCompare() && !props.isComparing}>
              <button class={toolbarButton} onClick={() => props.setIsComparing(true)}>
                <i class="fa-solid fa-code-compare"></i><span>{props.t('file').compare}</span>
              </button>
            </Show>
            <Show when={showFileView() && !props.isEditing}>
              <Show when={useDefaultApp()} fallback={
                <button class={toolbarButton} title={props.t('file').open_in_vscode} aria-label={props.t('file').open_in_vscode} onClick={handleOpenInVsCode}>
                  <img src={vsCodeIcon} class="h-4 w-4" alt="VS Code" />
                </button>
              }>
                <button class={toolbarButton} title={props.t('file').open_default_app} aria-label={props.t('file').open_default_app} onClick={handleOpenDefaultApp}>
                  <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </button>
              </Show>
              <Show when={isTextFile() && props.fileContent}>
                <button class={toolbarButton} title={props.t('file').copy_code} aria-label={props.t('file').copy_code} onClick={handleCopyCode}>
                  <i class="fa-regular fa-copy"></i>
                </button>
              </Show>
            </Show>
            <Show when={canBlame() || (blameOn() && showFileView() && isTextFile() && !props.isEditing)}>
              <button
                class={toolbarButton}
                classList={{ "!bg-blue-500/10 !text-blue-600 dark:!text-blue-400": blameOn() }}
                onClick={toggleBlame}
                title={blameError() ? `${props.t('blame').error}: ${blameError()}` : props.t('blame').toggle_hint}
                aria-pressed={blameOn()}
              >
                <i class={`fa-solid ${blameLoading() ? "fa-spinner animate-spin" : blameError() && blameOn() ? "fa-circle-exclamation text-amber-500" : "fa-user-clock"}`}></i>
                <span>{props.t('blame').toggle}</span>
              </button>
            </Show>
            <Show when={currentPath() && !props.isEditing}>
              <button class={toolbarButton} onClick={() => props.setShowHistory(!props.showHistory)}>
                <Show when={!props.showHistory} fallback={<><i class="fa-solid fa-folder"></i><span>{props.t('file').files}</span></>}>
                  <i class="fa-solid fa-clock-rotate-left" /><span>{props.t('file').history}</span>
                </Show>
              </button>
            </Show>
          </div>
        </div>

        {/* Último commit do caminho */}
        <Show when={!props.showHistory && (props.lastCommitLoading || props.lastCommit)}>
          <div class="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-xl text-xs flex items-center gap-2 min-h-[38px]">
            <Show when={!props.lastCommitLoading && props.lastCommit} fallback={
              <>
                <span class="h-[18px] w-[18px] rounded-full bg-gray-300/70 dark:bg-gray-700/70 animate-pulse" />
                <SkeletonBar class="w-24" />
                <SkeletonBar class="w-72" />
                <SkeletonBar class="ml-auto w-28" />
              </>
            }>
              <img src={getGravatarUrl(props.lastCommit?.email || '', 80)} alt={props.lastCommit?.author} class="w-[18px] h-[18px] rounded-full shadow-sm" />
              <b class="text-sm">{props.lastCommit?.author}</b>
              <span class="truncate clicked_label" onClick={() => props.onSelectCommit(props.lastCommit?.hash || '')}>
                <CommitMessage message={props.lastCommit?.message || ''} />
              </span>
              <span class="ml-auto font-mono clicked_label" onClick={() => props.onSelectCommit(props.lastCommit?.hash || '')}>
                {props.lastCommit?.hash.slice(0, 7)}
              </span>
              <div class="text-xs w-[180px] text-right truncate text-gray-500 dark:text-gray-400">{formatRelativeDate(props.lastCommit?.date || '', props.t, props.locale)}</div>
            </Show>
          </div>
        </Show>

        {/* Pasta */}
        <Show when={props.isDirectory && !props.showHistory}>
          <div class="overflow-auto rounded-xl border border-gray-300 dark:border-gray-700 shrink-0">
            <table class="w-full text-left border-collapse table-striped">
              <thead class="sticky top-0 left-0 z-10">
                <tr class="border-b border-gray-300 bg-gray-200 dark:border-gray-700 dark:bg-gray-700">
                  <th class="p-2 font-semibold whitespace-nowrap">{props.t('common').name}</th>
                  <th class="p-2 font-semibold">{props.t('commits').last_commit}</th>
                  <th class="p-2 font-semibold text-right whitespace-nowrap">{props.t('commits').commit_date}</th>
                </tr>
              </thead>
              <tbody>
                <Show when={currentPath()}>
                  <tr class="cursor-pointer" onClick={() => props.onGoBack(currentPath())}>
                    <td class="p-2" colspan={3}>
                      <div class="flex items-center gap-2"><i class="fa text-yellow-600 fa-folder"></i><span>..</span></div>
                    </td>
                  </tr>
                </Show>
                <Show when={props.directoryLoading}>
                  <For each={SKELETON_ROWS}>
                    {(row) => (
                      <tr>
                        <td class="p-2"><SkeletonBar class={row % 2 ? "w-28" : "w-40"} /></td>
                        <td class="p-2"><SkeletonBar class={row % 3 ? "w-64" : "w-48"} /></td>
                        <td class="p-2"><SkeletonBar class="ml-auto w-20" /></td>
                      </tr>
                    )}
                  </For>
                </Show>
                <Show when={props.directoryError}>
                  <tr><td class="p-4 text-sm text-red-500" colspan={3}>{props.t('file').folder_load_error}</td></tr>
                </Show>
                <For each={props.directoryEntries}>
                  {(entry) => (
                    <tr class="cursor-pointer" onClick={() => props.onFileClick(entry.path, !entry.isDir)}>
                      <td class="p-2">
                        <div class="flex items-center gap-2 min-w-0">
                          {entry.isDir
                            ? (entry.name.toLowerCase() === CLAUDE_FOLDER
                              ? <img src={claudeIcon} alt="" class="h-4 w-4" />
                              : <i class="fa text-yellow-600 fa-folder"></i>)
                            : <FileIcon fileName={entry.path} />}
                          <span class="block w-max max-w-[clamp(180px,30vw,520px)] truncate" title={entry.name}>{entry.name}</span>
                          <Show when={props.getChangeStatus?.(entry.path, entry.isDir)}>
                            {(status) => <ChangeBadge status={status()} title={props.t('file').folder_has_changes} />}
                          </Show>
                        </div>
                      </td>
                      <td class="p-2 text-gray-500 dark:text-gray-400 text-sm max-w-0 w-full">
                        <Show when={entry.commitLoaded} fallback={<SkeletonBar class="w-56 max-w-full" />}>
                          <span class="block truncate"><CommitMessage message={entry.lastCommit?.message || ''} /></span>
                        </Show>
                      </td>
                      <td class="p-2 text-gray-500 dark:text-gray-400 text-xs text-right whitespace-nowrap">
                        <Show when={entry.commitLoaded} fallback={<SkeletonBar class="ml-auto w-20" />}>
                          {entry.lastCommit?.date ? formatRelativeDate(entry.lastCommit.date, props.t, props.locale) : '--'}
                        </Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>

          {/* README da pasta */}
          <Show when={props.readme}>
            {(readme) => (
              <section class="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 shrink-0">
                <header class="flex items-center gap-2 border-b border-gray-300 dark:border-gray-700 px-4 py-2.5 text-sm">
                  <i class="fa-solid fa-book-open text-gray-400"></i>
                  <button class="font-medium hover:text-blue-500 hover:underline" onClick={() => props.onFileClick(readme().path, true)}>
                    {readme().path.split("/").pop()}
                  </button>
                </header>
                <div class="px-6 py-5 select-text">
                  <Show when={!readme().loading} fallback={
                    <div class="flex flex-col gap-3">
                      <SkeletonBar class="h-6 w-64" />
                      <SkeletonBar class="w-full" />
                      <SkeletonBar class="w-5/6" />
                      <SkeletonBar class="w-2/3" />
                    </div>
                  }>
                    <Show when={!readmeIsText()} fallback={
                      <pre class="whitespace-pre-wrap text-sm font-mono">{readme().content}</pre>
                    }>
                      <MarkdownViewer
                        content={readme().content || ""}
                        localBase={readme().folder}
                        loadLocalImage={props.loadReadmeImage}
                        onLocalLink={props.onReadmeLink}
                      />
                    </Show>
                  </Show>
                </div>
              </section>
            )}
          </Show>
        </Show>

        {/* Arquivo */}
        <Show when={showFileView()}>
          <Switch>
            <Match when={props.isEditing}>
              <FileEditPanel
                repoPath={props.repoPath}
                filePath={currentPath()}
                branchContent={props.hasMoreContent ? null : props.fileContent}
                searchPattern={activeReveal()?.pattern}
                initialLine={activeReveal()?.line}
                onDirtyChange={props.onEditorDirtyChange}
                onClose={() => props.setIsEditing(false)}
                t={props.t}
              />
            </Match>
            <Match when={props.isComparing}>
              <BranchComparePanel
                repoPath={props.repoPath}
                filePath={currentPath()}
                branch={props.selectedBranch}
                branchOptions={props.branchOptions}
                defaultBase={props.activeBranch}
                onClose={() => props.setIsComparing(false)}
                t={props.t}
              />
            </Match>
            <Match when={true}>
              <div class={`border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 flex flex-col min-h-[300px] ${!isTextFile() ? "items-center justify-center overflow-auto" : ""}`}>
                <div class={`bg-gray-300 dark:bg-gray-700 p-2 w-full rounded-t-xl flex items-center gap-2 text-sm ${!isTextFile() ? 'mb-auto' : ''}`}>
                  <FileIcon fileName={fileName()} />
                  <Show when={!props.fileLoading} fallback={<SkeletonBar class="w-32" />}>
                    <Show when={isTextFile()}>
                      <b>{(props.fileMeta?.lines || 0)} {props.t('file').lines}</b><span>-</span>
                    </Show>
                    <span>{formatSize(props.fileMeta?.size || 0)}</span>
                  </Show>
                  <Show when={showMarkdownToggle()}>
                    <div class="ml-auto inline-flex rounded-lg bg-gray-200 dark:bg-gray-800 p-0.5 text-xs" role="tablist">
                      <For each={[
                        { mode: "preview" as const, icon: "fa-eye", label: props.t('file').markdown_preview },
                        { mode: "code" as const, icon: "fa-code", label: props.t('file').markdown_code },
                      ]}>
                        {(option) => (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={markdownMode() === option.mode}
                            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors"
                            classList={{
                              "bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm": markdownMode() === option.mode,
                              "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white": markdownMode() !== option.mode,
                            }}
                            onClick={() => setMarkdownMode(option.mode)}
                          >
                            <i class={`fa-solid ${option.icon}`}></i>{option.label}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>

                <Switch>
                  <Match when={props.fileLoading}>
                    <div class="w-full p-4 flex flex-col gap-2.5">
                      <For each={[0, 1, 2, 3, 4, 5, 6, 7]}>
                        {(row) => <SkeletonBar class={["w-1/3", "w-2/3", "w-1/2", "w-3/4", "w-5/12", "w-2/3", "w-1/4", "w-1/2"][row]} />}
                      </For>
                    </div>
                  </Match>
                  <Match when={props.fileError}>
                    <div class="p-12 text-center text-sm text-red-500 mb-auto">{props.t('error').load_file}</div>
                  </Match>
                  <Match when={props.isAudio}>
                    <div class="w-full px-6 py-8 mb-auto">
                      <div class="mx-auto w-full max-w-3xl">
                        <AudioPlayer
                          src={props.fileContent ?? undefined}
                          fileName={currentPath()}
                          label={props.isWorktree ? props.t('file').working_tree : props.selectedBranch}
                          labelIcon={props.isWorktree ? "fa-folder-open" : "fa-code-branch"}
                          accent="blue"
                        />
                      </div>
                    </div>
                  </Match>
                  <Match when={props.isBinary || props.previewLimited}>
                    <div class="p-20 flex flex-col items-center justify-center text-center gap-4 mb-auto">
                      <i class="fa-solid fa-file-circle-exclamation text-6xl opacity-20"></i>
                      <div>
                        <p class="text-lg font-semibold">{props.t('file').preview_unavailable}</p>
                        <p class="text-sm opacity-60">
                          {props.previewLimited && !props.isBinary
                            ? props.t('file').preview_limited
                            : props.t('file').cannot_see_ext.replace('{{ext}}', currentPath().split('.').pop()?.toUpperCase() || '')}
                        </p>
                      </div>
                      <Show when={useDefaultApp()}>
                        <button class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-white hover:bg-blue-500" onClick={handleOpenDefaultApp}>
                          <i class="fa-solid fa-arrow-up-right-from-square"></i>
                          {props.t('file').open_default_app}
                        </button>
                      </Show>
                    </div>
                  </Match>
                  <Match when={props.isImage}>
                    <div class="p-8 flex flex-col items-center gap-4 mb-auto">
                      <div class="bg-checkered p-4 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg shadow-black/20">
                        <img src={props.fileContent!} alt="Preview" class="max-w-full max-h-[500px] object-contain" />
                      </div>
                    </div>
                  </Match>
                  <Match when={showMarkdownPreview()}>
                    <div class="px-8 py-6 select-text overflow-auto">
                      <MarkdownViewer
                        content={props.fileContent || ""}
                        localBase={currentFolder()}
                        loadLocalImage={props.loadReadmeImage}
                        onLocalLink={props.onReadmeLink}
                      />
                      <Show when={props.hasMoreContent}>
                        <div class="mt-6 p-4 rounded-md bg-yellow-100 dark:bg-yellow-900/10 text-yellow-700 dark:text-yellow-500 text-xs text-center flex flex-col items-center gap-2">
                          <div>
                            <i class="fa-solid fa-triangle-exclamation mr-2"></i>
                            {props.t('file').big_file} ({props.fileMeta?.lines || 0} {props.t('file').lines}).
                          </div>
                          <button
                            class="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 disabled:cursor-wait"
                            disabled={props.isLoadingMore}
                            onClick={() => props.onLoadMore()}
                          >
                            <Show when={props.isLoadingMore} fallback={props.t('file').load_next_page}>
                              <i class="fa-solid fa-spinner animate-spin mr-2"></i>{props.t('file').loading_page}
                            </Show>
                          </button>
                        </div>
                      </Show>
                    </div>
                  </Match>
                  <Match when={true}>
                    <CodePreviewer
                      fileName={fileName()}
                      content={props.fileContent || ''}
                      hasMore={props.hasMoreContent}
                      isLoadingMore={props.isLoadingMore}
                      onLoadMore={props.onLoadMore}
                      blame={blameOn() && canBlame() ? blame() : null}
                      onBlameClick={(sha) => props.onSelectCommit(sha)}
                      highlightLine={activeReveal()?.line}
                      highlightPattern={activeReveal()?.pattern ?? null}
                      revealNonce={activeReveal()?.nonce}
                    />
                  </Match>
                </Switch>
              </div>
            </Match>
          </Switch>
        </Show>

        {/* Histórico */}
        <Show when={props.showHistory}>
          <div class="border border-gray-300 dark:border-gray-700 rounded-xl overflow-auto">
            <div class="flex items-center bg-gray-200 dark:bg-gray-700 rounded-t-xl p-2 mb-2">
              <i class="fa-solid fa-clock-rotate-left mr-2" /> {props.t('file').commit_history}
            </div>
            <div class="p-2">
              <Show when={props.pathHistory} fallback={
                <div class="flex flex-col gap-3 p-2"><SkeletonBar class="w-2/3" /><SkeletonBar class="w-1/2" /><SkeletonBar class="w-3/5" /></div>
              }>
                <For each={props.pathHistory}>
                  {(c) => (
                    <div class="cm-commit-item" onClick={() => props.onSelectCommit(c.hash)}>
                      <div class="text-sm font-mono opacity-80">{c.hash.slice(0, 7)}</div>
                      <div class="font-semibold px-2 flex-1 truncate"><CommitMessage message={c.message} /></div>
                      <div class="text-xs ml-auto whitespace-nowrap flex items-center gap-2 w-[200px]">
                        <img src={getGravatarUrl(c.email, 80)} alt={c.author} class="w-[18px] h-[18px] rounded shadow-sm" />
                        <span class="opacity-50 truncate">{c.author}</span>
                      </div>
                      <div class="px-2 text-xs w-[182px] text-right truncate">{formatRelativeDate(c.date, props.t, props.locale)}</div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
