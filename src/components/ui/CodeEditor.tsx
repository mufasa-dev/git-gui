import { createEffect, createMemo, createSignal, JSX, on, Show } from "solid-js";
import { highlightCode } from "../../utils/highlight";
import { findMatches, positionOf, replaceAll, replacementFor, type FindOptions } from "../../utils/findMatches";
import { FindReplaceWidget } from "./FindReplaceWidget";

type Props = {
  value: string;
  fileName: string;
  onInput: (value: string) => void;
  onKeyDown?: JSX.EventHandler<HTMLTextAreaElement, KeyboardEvent>;
  /** Número da primeira linha exibida no gutter (trechos do diff começam no meio do arquivo). */
  startLine?: number;
  /** Ocupa toda a altura disponível e rola internamente (modo "código completo"). */
  fill?: boolean;
  /** Ativa Ctrl+F (buscar) e Ctrl+H (substituir). Funciona junto com `fill`. */
  findReplace?: boolean;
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
  // Cache por linha: ao digitar, só a linha alterada é recolorida.
  const cache = new Map<string, string>();
  let cacheFile = "";
  let textarea: HTMLTextAreaElement | undefined;
  let scroller: HTMLDivElement | undefined;
  let replaceInput: HTMLInputElement | undefined;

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

  // ── Buscar / substituir ────────────────────────────────────────────────

  const [findOpen, setFindOpen] = createSignal(false);
  const [showReplace, setShowReplace] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [replacement, setReplacement] = createSignal("");
  const [options, setOptions] = createSignal<FindOptions>({ caseSensitive: false, wholeWord: false, regex: false });
  const [current, setCurrent] = createSignal(-1);
  const [focusToken, setFocusToken] = createSignal(0);
  // Ponto do texto a partir do qual o "próximo resultado" é escolhido.
  let anchor = 0;

  const result = createMemo(() =>
    findOpen() ? findMatches(props.value, query(), options()) : { matches: [], error: null, limited: false },
  );

  // Ao mudar a busca (ou o texto), o resultado atual passa a ser o primeiro a partir do âncora.
  createEffect(on(result, (found) => {
    if (found.matches.length === 0) {
      setCurrent(-1);
      return;
    }
    const index = found.matches.findIndex((match) => match.start >= anchor);
    setCurrent(index === -1 ? 0 : index);
  }));

  // O editor só rola/seleciona quando a ação vem da busca. Digitar no editor
  // com a busca aberta atualiza os destaques, mas não mexe no cursor.
  const revealCurrentSoon = () => queueMicrotask(() => {
    if (current() >= 0) revealMatch(current());
  });
  createEffect(on([query, options], revealCurrentSoon, { defer: true }));

  /** Rola o editor até o resultado e o deixa selecionado no textarea. */
  const revealMatch = (index: number) => {
    const match = result().matches[index];
    if (!match || !textarea) return;
    textarea.setSelectionRange(match.start, match.end);
    if (!scroller) return;

    const style = getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || 24;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const { line, column } = positionOf(props.value, match.start);
    const lineText = lines()[line] ?? "";
    const visualColumn = lineText.slice(0, column).replace(/\t/g, "    ").length;
    const charWidth = measureCharWidth(style.font);
    const gutterWidth = scroller.querySelector<HTMLElement>(".code-editor-gutter")?.offsetWidth ?? 0;

    const top = paddingTop + line * lineHeight;
    if (top < scroller.scrollTop || top + lineHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 3);
    }
    // O gutter é "sticky" e cobre `gutterWidth` px à esquerda da área visível.
    const codeLeft = paddingLeft + visualColumn * charWidth;
    const codeRight = codeLeft + (match.end - match.start) * charWidth;
    const visibleCode = scroller.clientWidth - gutterWidth;
    if (codeLeft < scroller.scrollLeft || codeRight > scroller.scrollLeft + visibleCode) {
      scroller.scrollLeft = Math.max(0, codeLeft - visibleCode / 3);
    }
  };

  let measuredFont = "";
  let measuredWidth = 8;
  const measureCharWidth = (font: string) => {
    if (font === measuredFont) return measuredWidth;
    const context = document.createElement("canvas").getContext("2d");
    if (context) {
      context.font = font;
      measuredWidth = context.measureText("0123456789").width / 10 || 8;
      measuredFont = font;
    }
    return measuredWidth;
  };

  const openFind = (withReplace: boolean, fromEditor: boolean) => {
    // Como no VS Code, a seleção só vira o termo de busca quando o atalho é
    // usado no editor (e não de dentro da própria barra de busca).
    if (textarea && fromEditor) {
      const { selectionStart, selectionEnd, value } = textarea;
      const selected = value.slice(selectionStart, selectionEnd);
      if (selected && !selected.includes("\n")) setQuery(selected);
      anchor = selectionStart;
    }
    if (withReplace) setShowReplace(true);
    setFindOpen(true);
    setFocusToken((token) => token + 1);
    revealCurrentSoon();
  };

  const closeFind = () => {
    setFindOpen(false);
    textarea?.focus();
  };

  const step = (direction: 1 | -1) => {
    const total = result().matches.length;
    if (total === 0) return;
    const next = current() < 0 ? 0 : (current() + direction + total) % total;
    anchor = result().matches[next].start;
    setCurrent(next);
    revealMatch(next);
  };

  /**
   * Troca um trecho do texto pelo textarea (via `insertText`) para a mudança
   * entrar no desfazer nativo: Ctrl+Z volta a substituição como uma edição comum.
   */
  const applyEdit = (start: number, end: number, text: string) => {
    if (!textarea) return;
    const keepFocus = document.activeElement as HTMLElement | null;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(start, end);
    const done = text === ""
      ? document.execCommand("delete")
      : document.execCommand("insertText", false, text);
    if (!done) props.onInput(props.value.slice(0, start) + text + props.value.slice(end));
    keepFocus?.focus({ preventScroll: true });
  };

  const replaceCurrent = () => {
    const found = result();
    const index = current();
    const match = found.matches[index];
    if (!match || found.error) return;
    const text = replacementFor(props.value, match, query(), replacement(), options());
    anchor = match.start + text.length;
    applyEdit(match.start, match.end, text);
    replaceInput?.focus({ preventScroll: true });
    revealCurrentSoon();
  };

  const replaceEverything = () => {
    if (result().matches.length === 0 || result().error) return;
    const next = replaceAll(props.value, query(), replacement(), options());
    if (next === props.value) return;
    applyEdit(0, props.value.length, next);
    replaceInput?.focus({ preventScroll: true });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && key === "f") {
      event.preventDefault();
      event.stopPropagation();
      openFind(false, event.target === textarea);
    } else if (mod && !event.altKey && key === "h") {
      event.preventDefault();
      event.stopPropagation();
      openFind(true, event.target === textarea);
    } else if (findOpen() && event.key === "F3") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (findOpen() && event.key === "Escape" && event.target === textarea) {
      event.preventDefault();
      setFindOpen(false);
    }
  };

  // Camada com os resultados destacados, por baixo do texto colorido.
  const matchLayer = createMemo(() => {
    const found = result();
    if (!findOpen() || found.matches.length === 0) return "";
    const text = props.value;
    const matches = found.matches;
    const currentIndex = current();
    const html: string[] = [];
    let first = 0;
    let offset = 0;

    for (const line of lines()) {
      const lineStart = offset;
      const lineEnd = offset + line.length;
      while (first < matches.length && matches[first].end <= lineStart) first++;

      let row = "";
      let position = lineStart;
      for (let k = first; k < matches.length && matches[k].start < lineEnd; k++) {
        const start = Math.max(matches[k].start, lineStart);
        const end = Math.min(matches[k].end, lineEnd);
        if (end <= start) continue;
        row += escapeHtml(text.slice(position, start));
        row += `<mark class="${k === currentIndex ? "code-find-current" : "code-find-match"}">${escapeHtml(text.slice(start, end))}</mark>`;
        position = end;
      }
      row += escapeHtml(text.slice(position, lineEnd));
      html.push(`<div class="code-editor-line">${row || "​"}</div>`);
      offset = lineEnd + 1;
    }
    return html.join("");
  });

  const editor = () => (
    <div
      ref={scroller}
      class={`code-editor font-mono text-sm ${props.fill ? "h-full overflow-auto custom-scrollbar" : "overflow-x-auto custom-scrollbar"} ${props.class ?? ""}`}
    >
      <div class="flex min-h-full min-w-max">
        <pre class="code-editor-gutter sticky left-0 z-10 m-0 shrink-0 select-none border-r border-gray-300 bg-gray-50 px-2 text-right text-[11px] text-gray-400 dark:border-gray-700 dark:bg-gray-900">
          {gutter()}
        </pre>
        <div class="code-editor-stack grid flex-1">
          <Show when={props.findReplace && findOpen()}>
            <div class="code-editor-layer code-editor-matches pointer-events-none" aria-hidden="true" innerHTML={matchLayer()} />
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

  return (
    <Show when={props.findReplace} fallback={editor()}>
      <div class={`relative ${props.fill ? "h-full" : ""}`} onKeyDown={handleKeyDown}>
        <Show when={findOpen()}>
          <FindReplaceWidget
            query={query()}
            replacement={replacement()}
            options={options()}
            showReplace={showReplace()}
            total={result().matches.length}
            current={current()}
            limited={result().limited}
            error={result().error}
            focusToken={focusToken()}
            replaceRef={(el) => (replaceInput = el)}
            onQuery={(value) => setQuery(value)}
            onReplacement={setReplacement}
            onOptions={setOptions}
            onToggleReplace={() => setShowReplace((value) => !value)}
            onNext={() => step(1)}
            onPrevious={() => step(-1)}
            onReplace={replaceCurrent}
            onReplaceAll={replaceEverything}
            onClose={closeFind}
          />
        </Show>
        {editor()}
      </div>
    </Show>
  );
}
