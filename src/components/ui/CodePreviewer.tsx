import { createEffect, createMemo, For, on, onCleanup, Show } from "solid-js";
import { highlightCode } from "../../utils/highlight";
import { markMatchesInElement } from "../../utils/codeSearch";
import { useApp } from "../../context/AppContext";

type Props = {
    content: string;
    fileName: string;
    hasMore?: boolean;
    isLoadingMore?: boolean;
    onLoadMore?: () => void;
    /** Linha (começa em 1) destacada, vinda de um resultado da pesquisa. */
    highlightLine?: number;
    /** Ocorrências da pesquisa a marcar no código. */
    highlightPattern?: RegExp | null;
    /** Muda a cada clique num resultado: rola até a linha de novo. */
    revealNonce?: number;
};

/** Limite de linhas marcadas de uma vez (arquivos enormes com muitas ocorrências). */
const MAX_MARKED_LINES = 3000;

export default function CodePreviewer(props: Props) {
    const { t } = useApp();
    let viewport: HTMLDivElement | undefined;
    let markedLines = new Set<number>();
    let flashTimer: number | undefined;

    const allLines = createMemo(() => {
        if (!props.content) return [];
        const lines = props.content.split("\n");
        return props.content.endsWith("\n") ? lines.slice(0, -1) : lines;
    });

    const canLoadMore = () => Boolean(props.hasMore && props.onLoadMore);

    const codeCell = (line: number) =>
        viewport?.querySelector<HTMLTableCellElement>(`tr[data-line="${line}"] > td:last-child`) ?? null;

    // Marca as ocorrências da pesquisa sobre o código já colorido.
    createEffect(on([allLines, () => props.highlightPattern, () => props.fileName], ([lines, pattern]) => {
        requestAnimationFrame(() => {
            for (const line of markedLines) {
                const cell = codeCell(line);
                if (cell && lines[line - 1] !== undefined) cell.innerHTML = highlightCode(lines[line - 1], props.fileName);
            }
            markedLines = new Set();
            if (!pattern) return;

            for (let index = 0; index < lines.length && markedLines.size < MAX_MARKED_LINES; index++) {
                pattern.lastIndex = 0;
                if (!pattern.test(lines[index])) continue;
                const cell = codeCell(index + 1);
                if (cell && markMatchesInElement(cell, pattern, "code-search-mark") > 0) markedLines.add(index + 1);
            }
        });
    }));

    // Rola até a linha do resultado e dá um destaque rápido.
    createEffect(on(() => props.revealNonce, (nonce) => {
        if (!nonce || !props.highlightLine) return;
        const line = props.highlightLine;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const row = viewport?.querySelector<HTMLTableRowElement>(`tr[data-line="${line}"]`);
            if (!row) return;
            row.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
            row.classList.remove("code-line-reveal");
            void row.offsetWidth; // reinicia a animação
            row.classList.add("code-line-reveal");
            window.clearTimeout(flashTimer);
            flashTimer = window.setTimeout(() => row.classList.remove("code-line-reveal"), 1600);
        }));
    }));

    onCleanup(() => window.clearTimeout(flashTimer));

    return (
        <div class="h-full flex flex-col min-w-0 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md overflow-hidden">
            <div ref={viewport} class="code-viewport overflow-auto flex-1 font-mono text-sm">
                <table class="w-full border-collapse table-fixed">
                    <tbody>
                        <For each={allLines()}>
                            {(line, index) => (
                                <tr
                                    data-line={index() + 1}
                                    class="transition-colors group"
                                    classList={{
                                        "code-line-active": props.highlightLine === index() + 1,
                                        "hover:bg-gray-100 dark:hover:bg-white/5": props.highlightLine !== index() + 1,
                                    }}
                                >
                                    <td
                                        class="w-12 min-w-[3rem] text-right px-3 select-none border-r border-gray-200 dark:border-gray-800 text-[11px] bg-gray-50/50 dark:bg-gray-900/20"
                                        classList={{
                                            "text-gray-400": props.highlightLine !== index() + 1,
                                            "text-amber-600 dark:text-amber-400 font-semibold": props.highlightLine === index() + 1,
                                        }}
                                    >
                                        {index() + 1}
                                    </td>
                                    <td
                                        class="px-4 whitespace-pre select-text leading-6 text-left"
                                        innerHTML={highlightCode(line, props.fileName)}
                                    />
                                </tr>
                            )}
                        </For>
                    </tbody>
                </table>

                <Show when={canLoadMore()}>
                    <div class="p-4 bg-yellow-100 dark:bg-yellow-900/10 text-yellow-700 dark:text-yellow-500 text-xs text-center border-t dark:border-gray-800 flex flex-col items-center gap-2">
                        <div>
                            <i class="fa-solid fa-triangle-exclamation mr-2"></i>
                            {t('file').big_file} ({allLines().length} {t('file').lines}).
                        </div>
                        <button
                            class="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 disabled:cursor-wait"
                            disabled={props.isLoadingMore}
                            onClick={() => props.onLoadMore?.()}
                        >
                            <Show when={props.isLoadingMore} fallback={t('file').load_next_page}>
                                <i class="fa-solid fa-spinner animate-spin mr-2"></i>{t('file').loading_page}
                            </Show>
                        </button>
                    </div>
                </Show>
            </div>
        </div>
    );
}
