import { createMemo, JSX, onCleanup, onMount, Show } from "solid-js";
import { highlightCode } from "../../utils/highlight";
import { findMatches, type FindMatch } from "../../utils/findMatches";
import { splitMatches } from "../../utils/codeSearch";
import { FindScope, useFindScope, type FindEditorHandle } from "./FindScope";

type Props = {
  value: string;
  fileName: string;
  onInput: (value: string) => void;
  onKeyDown?: JSX.EventHandler<HTMLTextAreaElement, KeyboardEvent>;
  /** Número da primeira linha exibida no gutter (trechos do diff começam no meio do arquivo). */
  startLine?: number;
  /** Ocupa toda a altura disponível e rola internamente (modo "código completo"). */
  fill?: boolean;
  /**
   * Ativa Ctrl+F (buscar) e Ctrl+H (substituir) só neste editor. Dentro de um
   * `<FindScope>` isso não é necessário: o editor já entra na busca do escopo.
   */
  findReplace?: boolean;
  searchPattern?: RegExp | null;
  initialLine?: number;
  class?: string;
  ref?: (el: HTMLTextAreaElement) => void;
  lineClass?: (index: number) => string;
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Editor de código com syntax highlight: um <textarea> com o texto transparente
 * por cima de uma camada colorida (mesmo highlighter do DiffViewer). Os dois
 * ficam na mesma célula de grid, então têm sempre o mesmo tamanho e rolam juntos.
 */
export default function CodeEditor(props: Props) {
  const scope = useFindScope();
  if (!scope && props.findReplace) {
    return (
      <FindScope class={props.fill ? "h-full" : ""}>
        <EditorBody {...props} />
      </FindScope>
    );
  }
  return <EditorBody {...props} />;
}

function EditorBody(props: Props) {
  const scope = useFindScope();
  // Cache por linha: ao digitar, só a linha alterada é recolorida.
  const cache = new Map<string, string>();
  let cacheFile = "";
  let root: HTMLDivElement | undefined;
  let textarea: HTMLTextAreaElement | undefined;
  let matchLayerEl: HTMLDivElement | undefined;

  const lines = createMemo(() => props.value.split("\n"));

  const highlighted = createMemo(() => {
    if (cacheFile !== props.fileName) {
      cache.clear();
      cacheFile = props.fileName;
    }
    if (cache.size > 20000) cache.clear();

    return lines().map((line, index) => {
      let html = cache.get(line);
      if (html === undefined) {
        try {
          html = highlightCode(line, props.fileName);
        } catch {
          html = escapeHtml(line);
        }
        cache.set(line, html);
      }
      // Linha vazia precisa de conteúdo para manter a altura.
      const extra = props.lineClass?.(index);
      return `<div class="code-editor-line${extra ? ` ${extra}` : ""}">${html || "​"}</div>`;
    }).join("");
  });

  const gutter = createMemo(() => {
    const start = Math.max(props.startLine ?? 1, 1);
    return lines().map((_, i) => start + i).join("\n");
  });

  // ── Buscar / substituir (coordenado pelo FindScope) ─────────────────────

  const matches = createMemo<FindMatch[]>(() =>
    scope?.open() ? findMatches(props.value, scope.query(), scope.options()).matches : [],
  );

  const handle: FindEditorHandle = {
    root: () => root,
    textarea: () => textarea,
    value: () => props.value,
    matches,
    applyEdit: (start, end, text) => {
      if (!textarea) return;
      const previousFocus = document.activeElement as HTMLElement | null;
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(start, end);
      // Pelo textarea, a troca entra no desfazer nativo (Ctrl+Z).
      const done = text === ""
        ? document.execCommand("delete")
        : document.execCommand("insertText", false, text);
      if (!done) props.onInput(props.value.slice(0, start) + text + props.value.slice(end));
      previousFocus?.focus({ preventScroll: true });
    },
    reveal: (index) => {
      const match = matches()[index];
      if (!match || !textarea) return;
      textarea.setSelectionRange(match.start, match.end);
      requestAnimationFrame(() => {
        matchLayerEl?.querySelector(".code-find-current")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    },
  };

  if (scope) onCleanup(scope.register(handle));

  // Camada com os resultados destacados, por baixo do texto colorido.
  const matchLayer = createMemo(() => {
    const found = matches();
    if (found.length === 0) return "";
    const position = scope?.current();
    const currentIndex = position && position.editor === handle ? position.index : -1;
    const text = props.value;
    const html: string[] = [];
    let first = 0;
    let offset = 0;

    for (const line of lines()) {
      const lineStart = offset;
      const lineEnd = offset + line.length;
      while (first < found.length && found[first].end <= lineStart) first++;

      let row = "";
      let cursor = lineStart;
      for (let k = first; k < found.length && found[k].start < lineEnd; k++) {
        const start = Math.max(found[k].start, lineStart);
        const end = Math.min(found[k].end, lineEnd);
        if (end <= start) continue;
        row += escapeHtml(text.slice(cursor, start));
        row += `<mark class="${k === currentIndex ? "code-find-current" : "code-find-match"}">${escapeHtml(text.slice(start, end))}</mark>`;
        cursor = end;
      }
      row += escapeHtml(text.slice(cursor, lineEnd));
      html.push(`<div class="code-editor-line">${row || "​"}</div>`);
      offset = lineEnd + 1;
    }
    return html.join("");
  });

  // Camada com os termos da pesquisa em arquivos. Só as linhas com ocorrência levam
  // texto: digitar nas outras não muda o HTML, então o DOM nem é tocado.
  const searchLayer = createMemo(() => {
    const pattern = props.searchPattern;
    if (!pattern) return "";
    let found = false;
    const html = lines().map((line) => {
      const segments = splitMatches(line, pattern);
      if (!segments.some((segment) => segment.match)) return `<div class="code-editor-line">​</div>`;
      found = true;
      const row = segments
        .map(({ text, match }) => match ? `<mark class="code-search-term">${escapeHtml(text)}</mark>` : escapeHtml(text))
        .join("");
      return `<div class="code-editor-line">${row}</div>`;
    });
    return found ? html.join("") : "";
  });

  onMount(() => {
    const line = props.initialLine;
    if (!line || !props.fill) return;
    requestAnimationFrame(() => {
      if (!root || !textarea) return;
      const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight) || 24;
      root.scrollTop = Math.max(0, (line - 0.5) * lineHeight - root.clientHeight / 2);
    });
  });

  return (
    <div
      ref={root}
      class={`code-editor font-mono text-sm ${props.fill ? "h-full overflow-auto custom-scrollbar" : "overflow-x-auto custom-scrollbar"} ${props.class ?? ""}`}
    >
      <div class="flex min-h-full min-w-max">
        <pre class="code-editor-gutter sticky left-0 z-10 m-0 shrink-0 select-none border-r border-gray-300 bg-gray-50 px-2 text-right text-[11px] text-gray-400 dark:border-gray-700 dark:bg-gray-900">
          {gutter()}
        </pre>
        <div class="code-editor-stack grid flex-1">
          <Show when={searchLayer()}>
            <div class="code-editor-layer code-editor-matches pointer-events-none" aria-hidden="true" innerHTML={searchLayer()} />
          </Show>
          <Show when={matches().length > 0}>
            <div ref={matchLayerEl} class="code-editor-layer code-editor-matches pointer-events-none" aria-hidden="true" innerHTML={matchLayer()} />
          </Show>
          <div class="code-editor-layer code-editor-highlight pointer-events-none text-gray-800 dark:text-gray-100"
            aria-hidden="true" innerHTML={highlighted()} />
          <textarea
            ref={(el) => {
              textarea = el;
              props.ref?.(el);
            }}
            class="code-editor-layer code-editor-input select-text resize-none overflow-hidden bg-transparent text-transparent caret-gray-900 outline-none selection:bg-blue-500/30 dark:caret-white"
            wrap="off"
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            rows={1}
            value={props.value}
            onInput={(e) => props.onInput(e.currentTarget.value)}
            onKeyDown={props.onKeyDown}
          />
        </div>
      </div>
    </div>
  );
}
