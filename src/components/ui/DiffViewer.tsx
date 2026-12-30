import { createEffect, createMemo, createRenderEffect, createSignal, For, on, Show } from "solid-js";
import { Diff } from "../../models/Diff.model";
import { loadGitMedia, loadMedia } from "../../services/imageService";
import AudioPlayer, { AudioMeta, formatTime } from "./AudioPlayer";
import Dialog from "./Dialog";
import MergeResolver from "../repo/MergeResolver";
import { notify } from "../../utils/notifications";
import { readWorktreeFile, saveWorktreeFile } from "../../services/gitService";
import vsCodeIcon from "../../assets/vscode.png";
import forkIcon from "../../assets/fork.png";
import alertIcon from "../../assets/alert.png";
import { openInDefaultApp, openVsCodeDiff } from "../../services/openService";
import { highlightCode } from "../../utils/highlight";
import { markMatchesInElement, markRangeInElement } from "../../utils/codeSearch";
import { buildSplitRows, DiffLine, ignoreWhitespaceChanges, markIntralineChanges, parseDiff } from "../../utils/diffLines";
import { diffLayout, ignoreWhitespace, setDiffLayout, setIgnoreWhitespace } from "../../services/diffPreferences";
import { canOpenInDefaultApp, formatSize, isAudioFile } from "../../utils/file";
import { useApp } from "../../context/AppContext";

type Props = {
  key?: string | null;
  path: string;
  diff: Diff;
  class: string;
  file: string;
  isStaged?: boolean;
  /** Status do arquivo no Local Changes (untracked, added, modified, deleted...). */
  status?: string;
  onSaveSuccess?: (file: string) => void;
  onMergeStatusChange?: (active: boolean) => void;
  hunkAction?: "stage" | "unstage";
  onHunkAction?: (patch: string, reverse: boolean) => Promise<void>;
  onNormalizeEol?: () => Promise<void>;
  /** Diff paginado: carrega as próximas linhas. */
  onLoadMore?: () => void;
  loadingMore?: boolean;
  /** Texto a grifar nas linhas do diff (ex.: o da busca no histórico). */
  markPattern?: RegExp | null;
};

export function buildHunkPatch(diff: string, index: number): string | null {
  const parts = splitPatch(diff);
  const hunk = parts.hunks[index];
  if (!hunk || !parts.header.some(line => line.startsWith("--- "))) return null;
  return [...parts.header, ...hunk].join("\n") + "\n";
}

function splitPatch(diff: string): { header: string[]; hunks: string[][] } {
  const lines = (diff || "").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const header: string[] = [];
  const hunks: string[][] = [];
  for (const line of lines) {
    if (line.startsWith("@@")) {
      hunks.push([line]);
    } else if (hunks.length === 0) {
      header.push(line);
    } else {
      hunks[hunks.length - 1].push(line);
    }
  }
  return { header, hunks };
}

const LINE_COLORS: Record<DiffLine["type"], string> = {
  add: "bg-green-100 dark:bg-green-900/30 text-green-900 dark:text-green-200",
  del: "bg-red-100 dark:bg-red-900/30 text-red-900 dark:text-red-200",
  hunk: "bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-300 font-bold opacity-80",
  ctx: "hover:bg-gray-50 dark:hover:bg-white/5",
};

function LineNumber(props: { value?: number }) {
  return (
    <div class="w-12 min-w-[48px] text-right px-2 text-gray-400 select-none border-r border-gray-300 dark:border-gray-700 text-[11px] flex items-center justify-end bg-gray-50/50 dark:bg-slate-900/20">
      {props.value}
    </div>
  );
}

/** Código da linha com syntax highlight, o trecho que mudou e o texto pesquisado. */
function LineCode(props: { line: DiffLine; file: string; markPattern?: RegExp | null; class: string }) {
  const paint = (element: HTMLElement) => createRenderEffect(() => {
    const { line, markPattern } = props;
    element.innerHTML = highlightCode(line.content, props.file);
    // Uma <div> vazia some da cópia; a quebra mantém a linha em branco.
    if (!element.textContent) element.innerHTML = "<br>";
    if (line.type === "hunk") return;
    if (line.changed) markRangeInElement(element, line.changed, line.type === "add" ? "diff-word-add" : "diff-word-del");
    if (markPattern) markMatchesInElement(element, markPattern, "code-search-mark");
  });
  return <div class={`select-text font-mono leading-6 ${props.class}`} ref={paint} />;
}

export default function DiffViewer(props: Props) {
  const patchParts = createMemo(() => splitPatch(props.diff.diff));
  const parsedLines = createMemo(() => parseDiff(props.diff.diff));
  // Só muda o que aparece na tela: preparar/desfazer trecho usa sempre o diff original.
  const visibleDiff = createMemo(() => ignoreWhitespace()
    ? ignoreWhitespaceChanges(parsedLines(), props.diff.hasMore ? patchParts().hunks.length - 1 : undefined)
    : { lines: parsedLines(), hiddenHunks: 0 });
  const diffLines = createMemo(() => markIntralineChanges(visibleDiff().lines));
  const splitRows = createMemo(() => diffLayout() === "split" ? buildSplitRows(diffLines()) : []);
  const onlyWhitespace = () => diffLines().length === 0 && parsedLines().length > 0;
  // Lado em que a seleção começou: o texto do outro lado não entra na cópia.
  const [selectSide, setSelectSide] = createSignal<"old" | "new">();
  const [showMergeResolver, setShowMergeResolver] = createSignal(false);
  // Arquivo que estava selecionado quando o resolvedor abriu: carregar, salvar e
  // preparar usam sempre ele, mesmo que a seleção mude com o modal aberto.
  const [resolverFile, setResolverFile] = createSignal("");
  const openMergeResolver = () => {
    setResolverFile(props.file);
    setShowMergeResolver(true);
  };
  const [showEolDiff, setShowEolDiff] = createSignal(false);
  const [hunkBusy, setHunkBusy] = createSignal(false);
  const [eolBusy, setEolBusy] = createSignal(false);
  const eolOnly = () => Boolean(props.diff.lineEndingOnly) && !showEolDiff();
  const canUseHunks = () => Boolean(props.hunkAction && props.onHunkAction)
    && patchParts().header.some(line => line.startsWith("--- "));
  // Com o diff cortado, o último trecho pode estar incompleto: preparar/remover
  // só parte dele aplicaria uma mudança pela metade. Fica bloqueado até carregar o resto.
  const isIncompleteHunk = (index?: number) =>
    Boolean(props.diff.hasMore) && index !== undefined && index === patchParts().hunks.length - 1;
  const formatCount = (value: number) => value.toLocaleString(locale());

  createEffect(on(() => props.file, () => setShowEolDiff(false), { defer: true }));

  const runHunkAction = async (index?: number) => {
    if (index === undefined || hunkBusy() || !props.onHunkAction) return;
    const parts = patchParts();
    const hunk = parts.hunks[index];
    if (!hunk) return;
    setHunkBusy(true);
    try {
      await props.onHunkAction([...parts.header, ...hunk].join("\n") + "\n", props.hunkAction === "unstage");
    } finally {
      setHunkBusy(false);
    }
  };

  const runNormalizeEol = async () => {
    if (!props.onNormalizeEol || eolBusy()) return;
    setEolBusy(true);
    try {
      await props.onNormalizeEol();
    } finally {
      setEolBusy(false);
    }
  };

  const eolLabel = (value?: string) => (value || "?").toUpperCase();
  const { t, locale } = useApp();

  const isBinary = createMemo(() => {
    const d = props.diff.diff || "";
    // No começo da linha é aviso do git; com prefixo ("+", "-", " ") é conteúdo do arquivo.
    return Boolean(props.diff.isBinary) || /^(Binary files .* differ|GIT binary patch)$/m.test(d);
  });

  const previewUnavailable = createMemo(() => Boolean(props.file) && (
    isBinary() || props.diff.isPreviewable === false || Boolean(props.diff.truncated)
  ));

  const isImageDiff = createMemo(() => Boolean(props.diff.oldFile || props.diff.newFile) &&
    /\.(png|jpe?g|gif|webp|ico)$/i.test(props.file));
  const isAudioDiff = createMemo(() => Boolean(props.diff.oldFile || props.diff.newFile) &&
    isAudioFile(props.file));
  // Imagens e áudios usam o mesmo carregamento (data URL vinda do backend).
  const isMediaDiff = () => isImageDiff() || isAudioDiff();
  const [oldImg, setOldImg] = createSignal<string>();
  const [newImg, setNewImg] = createSignal<string>();
  const [mediaLoading, setMediaLoading] = createSignal(false);
  const [oldAudioMeta, setOldAudioMeta] = createSignal<AudioMeta>();
  const [newAudioMeta, setNewAudioMeta] = createSignal<AudioMeta>();

  createEffect(() => {
    props.onMergeStatusChange?.(showMergeResolver());
  });

  // Imagem nova não tem versão antiga; imagem apagada não tem versão nova.
  const isAddedImage = () => props.status === "untracked" || props.status === "added";
  const isDeletedImage = () => props.status === "deleted";

  // Nos detalhes do commit não há status: o próprio diff do git diz se o arquivo foi
  // criado ou apagado ("new file mode", "/dev/null"). Vale para imagem e áudio.
  const diffHeader = () => props.diff.diff ?? "";
  const isAddedMedia = () => props.status !== undefined
    ? isAddedImage()
    : /^new file mode/m.test(diffHeader()) || /^--- \/dev\/null/m.test(diffHeader())
      || /Binary files \/dev\/null and /.test(diffHeader())
      || (!props.diff.oldFile && !!props.diff.newFile);
  const isDeletedMedia = () => props.status !== undefined
    ? isDeletedImage()
    : /^deleted file mode/m.test(diffHeader()) || /^\+\+\+ \/dev\/null/m.test(diffHeader())
      || / and \/dev\/null differ/.test(diffHeader())
      || (!!props.diff.oldFile && !props.diff.newFile);

  let imageRequestId = 0;
  createEffect(async () => {
    const requestId = ++imageRequestId;
    const oldFile = props.diff.oldFile;
    const newFile = props.diff.newFile;
    const status = props.status;
    const staged = Boolean(props.isStaged);
    const repoPath = props.path;
    const relativeFile = props.file;

    if (!isMediaDiff()) {
      setOldImg(undefined);
      setNewImg(undefined);
      setMediaLoading(false);
      return;
    }

    setOldImg(undefined);
    setNewImg(undefined);
    setOldAudioMeta(undefined);
    setNewAudioMeta(undefined);
    setMediaLoading(true);

    // O Local Changes pode mandar o caminho relativo ao repositório.
    const resolvePath = (file: string) =>
      /^([a-zA-Z]:[\\/]|[\\/])/.test(file) ? file : `${repoPath.replace(/[\\/]+$/, "")}/${file}`;

    const load = async (file?: string | null) => {
      if (!file) return undefined;
      try {
        return await loadMedia(resolvePath(file));
      } catch {
        return undefined;
      }
    };

    const loadFromGit = async (spec: string) => {
      try {
        return await loadGitMedia(repoPath, spec);
      } catch {
        return undefined;
      }
    };

    let oldPromise: Promise<string | undefined>;
    let newPromise: Promise<string | undefined>;

    if (status !== undefined) {
      // Staged: compara HEAD com o index. Não staged: compara index com o disco.
      oldPromise = isAddedImage()
        ? Promise.resolve(undefined)
        : loadFromGit(staged ? `HEAD:${relativeFile}` : `:${relativeFile}`);
      newPromise = isDeletedImage()
        ? Promise.resolve(undefined)
        : staged ? loadFromGit(`:${relativeFile}`) : load(newFile);
    } else {
      oldPromise = load(oldFile);
      newPromise = load(newFile);
    }

    const [oldBase64, newBase64] = await Promise.all([oldPromise, newPromise]);

    if (requestId !== imageRequestId) return;
    setOldImg(oldBase64);
    setNewImg(newBase64);
    setMediaLoading(false);
  });

  // Status conhecido (Local Changes) decide pelos flags; no commit decide pelos arquivos extraídos.
  const showOldAudio = () => !isAddedMedia();
  const showNewAudio = () => !isDeletedMedia() || isAddedMedia();
  const isAudioComparison = () => showOldAudio() && showNewAudio();
  const durationDelta = createMemo(() => {
    const oldMeta = oldAudioMeta();
    const newMeta = newAudioMeta();
    if (!oldMeta || !newMeta) return undefined;
    return newMeta.duration - oldMeta.duration;
  });
  const formatDelta = (delta: number) =>
    `${delta >= 0 ? "+" : "−"}${formatTime(Math.abs(delta))}`;

  // Quem decide é o backend, que olha o arquivo inteiro. Procurar os marcadores no texto
  // do diff bloqueava qualquer código que só cita "<<<<<<<".
  const hasConflict = () => Boolean(props.diff.hasConflict);

  const canResolveConflict = createMemo(() => hasConflict() && !props.isStaged &&
    !previewUnavailable() && Boolean(props.diff.newFile));

  // PDF, Word, vídeo...: o VS Code também não mostra. Precisa do arquivo no disco.
  const useDefaultApp = () => isBinary() && Boolean(props.path) && props.status !== "deleted" && canOpenInDefaultApp(props.file);

  const handleOpenDefaultApp = async () => {
    try {
      await openInDefaultApp(props.path, props.file);
    } catch (error) {
      notify.error(t('error').error, String(error));
    }
  };

  const handleOpenVsCode = async () => {
    try {
      await openVsCodeDiff(props.path, props.file);
    } catch (error) {
      notify.error(t('error').error, String(error));
    }
  };

  const saveFileOnSave = async (resolvedContent: string) => {
    const file = resolverFile() || props.file;
    try {
      // Grava pelo caminho do repositório e confere o que foi gravado no disco.
      await saveWorktreeFile(props.path, file, resolvedContent);
      const written = await readWorktreeFile(props.path, file);
      if (written !== resolvedContent) {
        throw new Error("O arquivo gravado não confere com o resultado do merge. Tente salvar novamente.");
      }
      setShowMergeResolver(false);
      // Caminho relativo ao repositório (o mesmo usado para gravar). Quem marca
      // o arquivo como resolvido (git add) e avisa o usuário é o onSaveSuccess.
      if (props.onSaveSuccess) props.onSaveSuccess(file);
      else notify.success(t('common').success, t('merge').conflicts_resolved);
    } catch (err) {
      notify.error(t('error').saving, String(err));
    }
  }

  const hunkIndexOf = (line?: DiffLine) =>
    line?.hunkIndex !== undefined && line.hunkIndex >= 0 ? line.hunkIndex : undefined;

  const hunkButtonTitle = (line: DiffLine) => {
    if (isIncompleteHunk(line.hunkIndex)) return t('diff').hunk_incomplete;
    return ignoreWhitespace() ? t('diff').hunk_includes_whitespace : undefined;
  };

  const HunkButton = (cell: { line: DiffLine }) => (
    <Show when={canUseHunks()}>
      <div class="sticky right-0 flex shrink-0 items-center pr-2 pl-4 bg-blue-50 dark:bg-slate-800">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold opacity-100 transition-colors disabled:opacity-40"
          classList={{
            "border-green-500/50 text-green-700 hover:bg-green-500/15 dark:text-green-300": props.hunkAction === "stage",
            "border-amber-500/50 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300": props.hunkAction === "unstage",
          }}
          disabled={hunkBusy() || isIncompleteHunk(cell.line.hunkIndex)}
          title={hunkButtonTitle(cell.line)}
          onClick={(e) => {
            e.stopPropagation();
            void runHunkAction(cell.line.hunkIndex);
          }}
        >
          <i class={`fa-solid ${props.hunkAction === "stage" ? "fa-plus" : "fa-minus"}`}></i>
          {props.hunkAction === "stage" ? t('hunk').stage : t('hunk').unstage}
        </button>
      </div>
    </Show>
  );

  const SplitCell = (cell: { line?: DiffLine; side: "old" | "new" }) => (
    <div
      data-diff-line={cell.line?.type}
      data-diff-side={cell.side}
      class={`flex min-w-0 items-stretch ${cell.line ? LINE_COLORS[cell.line.type] : "diff-split-empty"}`}
      classList={{ "border-l border-gray-300 dark:border-gray-700": cell.side === "new" }}
    >
      <Show when={cell.line}>
        {(line) => (
          <>
            <LineNumber value={cell.side === "old" ? line().oldLine : line().newLine} />
            <LineCode line={line()} file={props.file} markPattern={props.markPattern}
              class="min-w-0 flex-1 px-3 whitespace-pre-wrap [overflow-wrap:anywhere]" />
          </>
        )}
      </Show>
    </div>
  );

  const DiffToolbar = () => {
    const button = "flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold transition-colors";
    const active = "bg-blue-600 text-white";
    const idle = "text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700";
    return (
      <div class="sticky left-0 mb-1 flex flex-wrap items-center justify-end gap-2 px-1 py-1 font-sans">
        <Show when={visibleDiff().hiddenHunks > 0 && !onlyWhitespace()}>
          <span class="mr-auto text-[11px] text-gray-500 dark:text-gray-400">
            {t('diff')[visibleDiff().hiddenHunks === 1 ? 'hidden_hunk' : 'hidden_hunks'].replace('{{count}}', String(visibleDiff().hiddenHunks))}
          </span>
        </Show>
        <button type="button" class={`${button} border ${ignoreWhitespace() ? `${active} border-blue-600` : `${idle} border-gray-300 dark:border-gray-600`}`}
          aria-pressed={ignoreWhitespace()} title={t('diff').ignore_whitespace_hint}
          onClick={() => setIgnoreWhitespace(!ignoreWhitespace())}>
          <i class="fa-solid fa-text-width"></i>{t('diff').ignore_whitespace}
        </button>
        <div class="flex items-center gap-0.5 rounded-md border border-gray-300 p-0.5 dark:border-gray-600" role="group">
          <button type="button" class={`${button} ${diffLayout() === "unified" ? active : idle}`}
            aria-pressed={diffLayout() === "unified"} onClick={() => setDiffLayout("unified")}>
            <i class="fa-solid fa-bars"></i>{t('diff').unified}
          </button>
          <button type="button" class={`${button} ${diffLayout() === "split" ? active : idle}`}
            aria-pressed={diffLayout() === "split"} onClick={() => setDiffLayout("split")}>
            <i class="fa-solid fa-table-columns"></i>{t('diff').split}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <Show when={isBinary() && isImageDiff() && !hasConflict()}>
        <div class="h-[100%] py-2">
          <div class="flex gap-4 p-4 border border-gray-300 dark:border-gray-900 rounded-md h-[100%] items-center">
            <Show when={!isAddedMedia()}>
              <div class="flex-1 flex flex-col items-center justify-center h-[100%] dark:border-gray-900"
                classList={{ "border-r": !isDeletedMedia() }}>
                <p class="text-sm text-gray-500 mb-auto">{isDeletedMedia() ? t('audio').deleted : t('merge').old_version}</p>
                <Show when={oldImg()} fallback={<p class="text-gray-400 mb-auto">{t('merge').not_avaliable}</p>}>
                  <img src={oldImg()} alt="Versão antiga" class="max-w-full max-h-96 object-contain mx-auto mb-auto" />
                </Show>
              </div>
            </Show>
            <Show when={!isDeletedMedia() || isAddedMedia()}>
              <div class="flex-1 flex flex-col items-center justify-center h-[100%]">
                <p class="text-sm text-gray-500 mb-auto">{isAddedMedia() ? t('audio').added : t('merge').new_version}</p>
                <Show when={newImg()} fallback={<p class="text-gray-400 mb-auto">{t('merge').not_avaliable}</p>}>
                  <img src={newImg()} alt="Versão nova" class="max-w-full max-h-96 object-contain mx-auto mb-auto" />
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={isAudioDiff() && !hasConflict()}>
        <div class="flex h-full overflow-auto px-2 py-4">
          <div class="m-auto flex w-full max-w-4xl flex-col gap-4">
            <Show when={isAudioComparison()}>
              <div class="flex flex-wrap items-center gap-2 px-1 text-xs text-gray-500 dark:text-slate-400">
                <i class="fa-solid fa-wave-square text-blue-500"></i>
                <span class="font-semibold text-gray-700 dark:text-slate-200">{t('audio').compare}</span>
                <Show when={oldAudioMeta() && newAudioMeta()}>
                  <span class="opacity-40">•</span>
                  <span>{t('audio').duration}:</span>
                  <span class="font-mono tabular-nums">
                    {formatTime(oldAudioMeta()!.duration)}
                    <i class="fa-solid fa-arrow-right-long mx-1.5 text-[10px] opacity-60"></i>
                    {formatTime(newAudioMeta()!.duration)}
                  </span>
                  <Show when={Math.abs(durationDelta() ?? 0) >= 0.5}>
                    <span class="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                      classList={{
                        "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300": (durationDelta() ?? 0) > 0,
                        "bg-rose-500/10 text-rose-700 dark:text-rose-300": (durationDelta() ?? 0) < 0,
                      }}>
                      {formatDelta(durationDelta()!)}
                    </span>
                  </Show>
                  <Show when={oldAudioMeta()!.size && newAudioMeta()!.size}>
                    <span class="opacity-40">•</span>
                    <span class="font-mono tabular-nums">
                      {formatSize(oldAudioMeta()!.size)}
                      <i class="fa-solid fa-arrow-right-long mx-1.5 text-[10px] opacity-60"></i>
                      {formatSize(newAudioMeta()!.size)}
                    </span>
                  </Show>
                </Show>
              </div>
            </Show>
            <Show when={showOldAudio()}>
              <AudioPlayer
                src={oldImg()}
                loading={mediaLoading()}
                fileName={props.file}
                label={isAudioComparison() ? t('merge').old_version : t('audio').deleted}
                labelIcon={isAudioComparison() ? "fa-clock-rotate-left" : "fa-trash-can"}
                accent="rose"
                onMeta={setOldAudioMeta}
              />
            </Show>
            <Show when={showNewAudio()}>
              <AudioPlayer
                src={newImg()}
                loading={mediaLoading()}
                fileName={props.file}
                label={isAudioComparison() ? t('merge').new_version : t('audio').added}
                labelIcon={isAudioComparison() ? "fa-wand-magic-sparkles" : "fa-plus"}
                accent="emerald"
                onMeta={setNewAudioMeta}
              />
            </Show>
          </div>
        </div>
      </Show>

      <Show when={previewUnavailable() && !isMediaDiff()}>
        <div class="h-full flex items-center justify-center p-8">
          <div class="max-w-xl w-full rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-8 text-center">
            <i class="fa-solid fa-file-circle-exclamation text-5xl text-amber-500 mb-4"></i>
            <h2 class="text-xl font-semibold mb-2">{t('file').preview_unavailable}</h2>
            <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">
              {isBinary() ? t('file').cannot_see_ext.replace('{{ext}}', props.file.split('.').pop()?.toUpperCase() || '') : t('file').preview_limited}
            </p>
            <Show when={props.diff.size !== undefined}>
              <p class="text-xs text-gray-500 mb-5">{t('file').size}: {formatSize(props.diff.size || 0)}</p>
            </Show>
            <Show when={useDefaultApp()} fallback={
              <button
                class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
                onClick={handleOpenVsCode}
              >
                <img src={vsCodeIcon} class="h-5" />
                {t('repository').vs_code}
              </button>
            }>
              <button
                class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
                onClick={handleOpenDefaultApp}
              >
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
                {t('file').open_default_app}
              </button>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={!previewUnavailable() && !isAudioDiff() && eolOnly() && (!hasConflict() || props.isStaged)}>
        <div class="h-full flex items-center justify-center p-8">
          <div class="max-w-xl w-full rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 p-8 text-center">
            <i class="fa-solid fa-arrow-turn-down text-4xl text-sky-500 mb-4"></i>
            <h2 class="text-xl font-semibold mb-2">{t('eol').only_title}</h2>
            <p class="text-sm text-gray-600 dark:text-gray-300 mb-5">
              {t('eol').only_desc
                .replace('{{index}}', eolLabel(props.diff.eol?.index))
                .replace('{{worktree}}', eolLabel(props.diff.eol?.worktree))}
            </p>
            <div class="flex flex-wrap items-center justify-center gap-3">
              <Show when={props.onNormalizeEol && !props.isStaged}>
                <button class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
                  disabled={eolBusy()} onClick={runNormalizeEol}>
                  <i class={`fa-solid ${eolBusy() ? "fa-spinner animate-spin" : "fa-wand-magic"}`}></i>
                  {t('eol').normalize_file.replace('{{eol}}', eolLabel(props.diff.eol?.index))}
                </button>
              </Show>
              <button class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-200 hover:bg-gray-300 dark:bg-slate-700 dark:hover:bg-slate-600"
                onClick={() => setShowEolDiff(true)}>
                {t('eol').show_anyway}
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={!previewUnavailable() && !isAudioDiff() && !eolOnly() && (!hasConflict() || props.isStaged)}>
        <div class="w-full min-w-full">
          <Show when={parsedLines().length > 0}>
            <DiffToolbar />
          </Show>
          <Show when={onlyWhitespace()}>
            <div class="flex min-h-32 flex-col items-center justify-center gap-3 p-6 text-center font-sans text-sm text-gray-500 dark:text-gray-400">
              <span>{t('diff').only_whitespace}</span>
              <button type="button" class="rounded-md bg-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-300 dark:bg-slate-700 dark:text-gray-200 dark:hover:bg-slate-600"
                onClick={() => setIgnoreWhitespace(false)}>
                {t('diff').show_whitespace}
              </button>
            </div>
          </Show>
          <div class="font-mono text-sm rounded-md w-full custom-scrollbar">
            <Show when={diffLayout() === "split"} fallback={
              <div class="min-w-max flex flex-col">
                <For each={diffLines()}>
                  {(line) => (
                    <div
                      data-diff-line={line.type}
                      data-hunk-index={hunkIndexOf(line)}
                      class={`flex items-stretch w-full border-b border-transparent last:border-0 ${LINE_COLORS[line.type]}`}
                    >
                      <LineNumber value={line.oldLine} />
                      <LineNumber value={line.newLine} />
                      <LineCode line={line} file={props.file} markPattern={props.markPattern} class="flex-1 px-4 whitespace-pre" />
                      <Show when={line.type === "hunk"}><HunkButton line={line} /></Show>
                    </div>
                  )}
                </For>
              </div>
            }>
              <div
                class="diff-split flex w-full flex-col"
                data-select-side={selectSide()}
                onMouseDown={(event) => {
                  const side = (event.target as HTMLElement).closest<HTMLElement>("[data-diff-side]")?.dataset.diffSide;
                  setSelectSide(side as "old" | "new" | undefined);
                }}
              >
                <For each={splitRows()}>
                  {(row) => (
                    <Show when={!row.hunk} fallback={
                      <div data-diff-line="hunk" data-hunk-index={hunkIndexOf(row.hunk)} class={`flex w-full items-stretch ${LINE_COLORS.hunk}`}>
                        <LineCode line={row.hunk!} file={props.file} class="min-w-0 flex-1 truncate px-4" />
                        <HunkButton line={row.hunk!} />
                      </div>
                    }>
                      <div class="grid w-full grid-cols-2" data-hunk-index={hunkIndexOf(row.left ?? row.right)}>
                        <SplitCell line={row.left} side="old" />
                        <SplitCell line={row.right} side="new" />
                      </div>
                    </Show>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show when={props.diff.hasMore}>
            <div class="sticky left-0 mt-1 flex flex-col items-center gap-2 rounded-md border-t bg-yellow-100 p-4 text-center text-xs text-yellow-700 dark:border-gray-800 dark:bg-yellow-900/10 dark:text-yellow-500">
              <div>
                <i class="fa-solid fa-triangle-exclamation mr-2"></i>
                {t('diff').partial
                  .replace('{{shown}}', formatCount(props.diff.shownLines ?? 0))
                  .replace('{{total}}', `${formatCount(props.diff.totalLines ?? 0)}${props.diff.totalExact === false ? '+' : ''}`)}
              </div>
              <Show when={props.onLoadMore}>
                <button
                  type="button"
                  class="rounded-md bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-500 disabled:cursor-wait disabled:opacity-50"
                  disabled={props.loadingMore}
                  onClick={() => props.onLoadMore?.()}
                >
                  <Show when={props.loadingMore} fallback={<><i class="fa-solid fa-angles-down mr-2"></i>{t('diff').load_more}</>}>
                    <i class="fa-solid fa-spinner mr-2 animate-spin"></i>{t('file').loading_page}
                  </Show>
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </Show>

      <Show when={hasConflict() && !props.isStaged && !previewUnavailable()}>
        <div class="flex flex-col items-center justify-center h-full w-full p-8 text-center rounded-lg">
          <div class="relative flex items-center justify-center w-32 h-32 mb-8">
            <img src={forkIcon} class="inline h-100 w-100" />
            <div class="absolute -bottom-2 -right-2 p-2">
              <img src={alertIcon} class="h-12 w-12" />
            </div>
          </div>
          <h2 class="text-3xl font-bold text-black dark:text-white mb-3">{t('merge').conflict_on.replace('{{file}}', props.file)}</h2>
          <p class="text-slate-400 text-lg max-w-xl mb-10">{t('merge').select_merge_strategy}</p>
          <div class="flex items-center gap-6 mb-8">
            <button
              disabled={!canResolveConflict()}
              onClick={openMergeResolver}
              class="flex items-center gap-3 px-4 py-2 rounded-lg text-lg font-semibold bg-blue-500 hover:bg-blue-400 disabled:opacity-40 text-white transition-colors duration-200 shadow-md"
            >
              {t('merge').resolve_conflict}
            </button>
            <button
              class="flex items-center gap-3 px-4 py-2 rounded-lg text-lg font-medium bg-gray-200 hover:bg-gray-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-800 dark:text-slate-200 transition-colors duration-200 shadow"
              onClick={handleOpenVsCode}
            >
              <img src={vsCodeIcon} class="inline h-6" />
              {t('merge').show_on_vs_code}
            </button>
          </div>
        </div>
      </Show>
      <Dialog open={showMergeResolver()} title={t('merge').resolve_conflicts} icon="fa-solid fa-code-merge" onClose={() => setShowMergeResolver(false)}
        panelClass="flex flex-col overflow-hidden" bodyClass="p-0 flex flex-1 min-h-0 flex-col overflow-hidden" width="97vw" height="95vh">
        <MergeResolver
          repoPath={props.path}
          diffContent={props.diff.diff}
          fileName={resolverFile() || props.file}
          onClose={() => setShowMergeResolver(false)}
          onSave={(resolvedContent) => saveFileOnSave(resolvedContent)}
        />
      </Dialog>
    </>
  );
}
