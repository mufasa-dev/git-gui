import { Accessor, createContext, createEffect, createMemo, createSignal, JSX, on, Show, useContext } from "solid-js";
import { buildFindRegExp, replaceAll, replacementFor, type FindMatch, type FindOptions } from "../../utils/findMatches";
import { FindReplaceWidget } from "./FindReplaceWidget";

/** O que cada CodeEditor dentro de um escopo de busca expõe para ele. */
export type FindEditorHandle = {
  /** Elemento raiz do editor (para ordenar os editores na ordem da tela). */
  root: () => HTMLElement | undefined;
  textarea: () => HTMLTextAreaElement | undefined;
  value: () => string;
  matches: Accessor<FindMatch[]>;
  /** Troca um trecho do texto entrando no desfazer (Ctrl+Z) do textarea. */
  applyEdit: (start: number, end: number, text: string) => void;
  /** Seleciona o resultado no textarea e rola até ele. */
  reveal: (index: number) => void;
};

type FindPosition = { editor: FindEditorHandle; index: number };

export type FindScopeApi = {
  open: Accessor<boolean>;
  query: Accessor<string>;
  options: Accessor<FindOptions>;
  current: Accessor<FindPosition | null>;
  register: (editor: FindEditorHandle) => () => void;
};

const FindScopeContext = createContext<FindScopeApi>();

export const useFindScope = () => useContext(FindScopeContext);

const isBefore = (a: HTMLElement | undefined, b: HTMLElement | undefined) =>
  !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/**
 * Busca/substituição (Ctrl+F / Ctrl+H) compartilhada por todos os CodeEditor
 * dentro dele: um painel só, resultados contados e navegados na ordem em que
 * os editores aparecem na tela (ex.: os trechos do Merge Resolver).
 */
export function FindScope(props: { class?: string; children: JSX.Element }) {
  const [editors, setEditors] = createSignal<FindEditorHandle[]>([]);
  const [open, setOpen] = createSignal(false);
  const [showReplace, setShowReplace] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [replacement, setReplacement] = createSignal("");
  const [options, setOptions] = createSignal<FindOptions>({ caseSensitive: false, wholeWord: false, regex: false });
  const [current, setCurrent] = createSignal<FindPosition | null>(null);
  const [focusToken, setFocusToken] = createSignal(0);
  let replaceInput: HTMLInputElement | undefined;
  let lastEditor: FindEditorHandle | undefined;
  // Ponto a partir do qual o "próximo resultado" é escolhido.
  let anchor: { editor?: FindEditorHandle; offset: number } = { offset: 0 };
  // Só rola/seleciona quando a mudança veio da busca, nunca enquanto o usuário digita no editor.
  let revealPending = false;

  const register = (editor: FindEditorHandle) => {
    setEditors((list) => [...list, editor]);
    return () => setEditors((list) => list.filter((item) => item !== editor));
  };

  const ordered = () =>
    [...editors()].sort((a, b) => (a.root() === b.root() ? 0 : isBefore(a.root(), b.root()) ? -1 : 1));

  const error = createMemo(() => {
    if (!open() || !query()) return null;
    try {
      buildFindRegExp(query(), options());
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });

  const counts = createMemo(() => ordered().map((editor) => editor.matches().length));
  const total = createMemo(() => counts().reduce((sum, count) => sum + count, 0));

  const globalIndex = createMemo(() => {
    const position = current();
    if (!position) return -1;
    let offset = 0;
    for (const editor of ordered()) {
      if (editor === position.editor) return offset + position.index;
      offset += editor.matches().length;
    }
    return -1;
  });

  const positionAt = (index: number): FindPosition | null => {
    let remaining = index;
    for (const editor of ordered()) {
      const count = editor.matches().length;
      if (remaining < count) return { editor, index: remaining };
      remaining -= count;
    }
    return null;
  };

  const reveal = (position: FindPosition | null) => {
    if (position) queueMicrotask(() => position.editor.reveal(position.index));
  };

  // Resultado atual = primeiro a partir do âncora (no editor do âncora ou nos seguintes).
  createEffect(on([counts, query, options], () => {
    const list = ordered();
    if (total() === 0) {
      setCurrent(null);
      return;
    }
    let next: FindPosition | null = null;
    const start = anchor.editor ? list.indexOf(anchor.editor) : -1;
    if (start >= 0) {
      const index = list[start].matches().findIndex((match) => match.start >= anchor.offset);
      if (index >= 0) next = { editor: list[start], index };
      for (let i = start + 1; !next && i < list.length; i++) {
        if (list[i].matches().length > 0) next = { editor: list[i], index: 0 };
      }
    }
    next ??= positionAt(0);
    setCurrent(next);
    if (revealPending) {
      revealPending = false;
      reveal(next);
    }
  }));

  createEffect(on([query, options], () => { revealPending = true; }, { defer: true }));

  const editorOf = (target: EventTarget | null) =>
    editors().find((editor) => editor.textarea() === target);

  const openFind = (withReplace: boolean, target: EventTarget | null) => {
    const editor = editorOf(target);
    if (editor) {
      const textarea = editor.textarea()!;
      const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
      if (selected && !selected.includes("\n")) setQuery(selected);
      anchor = { editor, offset: textarea.selectionStart };
      lastEditor = editor;
    }
    if (withReplace) setShowReplace(true);
    revealPending = true;
    setOpen(true);
    setFocusToken((token) => token + 1);
    if (current()) {
      revealPending = false;
      reveal(current());
    }
  };

  const close = () => {
    setOpen(false);
    (current()?.editor ?? lastEditor)?.textarea()?.focus();
  };

  const step = (direction: 1 | -1) => {
    const count = total();
    if (count === 0) return;
    const index = globalIndex() < 0 ? 0 : (globalIndex() + direction + count) % count;
    const next = positionAt(index);
    if (!next) return;
    anchor = { editor: next.editor, offset: next.editor.matches()[next.index].start };
    setCurrent(next);
    reveal(next);
  };

  const replaceCurrent = () => {
    const position = current();
    if (!position || error()) return;
    const { editor, index } = position;
    const match = editor.matches()[index];
    if (!match) return;
    const text = replacementFor(editor.value(), match, query(), replacement(), options());
    anchor = { editor, offset: match.start + text.length };
    revealPending = true;
    editor.applyEdit(match.start, match.end, text);
    replaceInput?.focus({ preventScroll: true });
  };

  const replaceEverything = () => {
    if (total() === 0 || error()) return;
    for (const editor of ordered()) {
      if (editor.matches().length === 0) continue;
      const value = editor.value();
      const next = replaceAll(value, query(), replacement(), options());
      if (next !== value) editor.applyEdit(0, value.length, next);
    }
    replaceInput?.focus({ preventScroll: true });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (editors().length === 0) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && (key === "f" || key === "h")) {
      event.preventDefault();
      event.stopPropagation();
      openFind(key === "h", event.target);
    } else if (open() && event.key === "F3") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (open() && event.key === "Escape" && editorOf(event.target)) {
      event.preventDefault();
      setOpen(false);
    }
  };

  const api: FindScopeApi = { open, query, options, current, register };

  return (
    <FindScopeContext.Provider value={api}>
      <div class={`relative ${props.class ?? ""}`} onKeyDown={handleKeyDown}
        onFocusIn={(event) => {
          const editor = editorOf(event.target);
          if (editor) lastEditor = editor;
        }}>
        <Show when={open()}>
          <FindReplaceWidget
            query={query()}
            replacement={replacement()}
            options={options()}
            showReplace={showReplace()}
            total={total()}
            current={globalIndex()}
            limited={false}
            error={error()}
            focusToken={focusToken()}
            replaceRef={(el) => (replaceInput = el)}
            onQuery={setQuery}
            onReplacement={setReplacement}
            onOptions={setOptions}
            onToggleReplace={() => setShowReplace((value) => !value)}
            onNext={() => step(1)}
            onPrevious={() => step(-1)}
            onReplace={replaceCurrent}
            onReplaceAll={replaceEverything}
            onClose={close}
          />
        </Show>
        {props.children}
      </div>
    </FindScopeContext.Provider>
  );
}
