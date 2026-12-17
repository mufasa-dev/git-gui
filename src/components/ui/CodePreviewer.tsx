import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { highlightCode } from "../../utils/highlight";
import { markMatchesInElement } from "../../utils/codeSearch";
import { useApp } from "../../context/AppContext";
import { getGravatarUrl } from "../../services/gravatarService";
import { formatDate } from "../../utils/date";
import type { BlameCommit, BlameResult } from "../../services/historyService";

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
    /** Autoria por linha (git blame). Mostra a coluna quando presente. */
    blame?: BlameResult | null;
    /** Clique num bloco de autoria: abre o commit. */
    onBlameClick?: (sha: string) => void;
};

/** Limite de linhas marcadas de uma vez (arquivos enormes com muitas ocorrências). */
const MAX_MARKED_LINES = 3000;

export default function CodePreviewer(props: Props) {
    const { t, locale } = useApp();
    const [hoveredCommit, setHoveredCommit] = createSignal<number | null>(null);

    /** Cor da faixa de idade: laranja (recente) → azul (antigo), pela ordem dos commits. */
    const blameAge = createMemo(() => {
        const commits = props.blame?.commits ?? [];
        const order = commits
            .map((commit, index) => ({ index, time: commit.uncommitted ? Number.MAX_SAFE_INTEGER : commit.time }))
            .sort((a, b) => a.time - b.time);
        const colors: string[] = [];
        order.forEach((item, rank) => {
            const ratio = order.length > 1 ? rank / (order.length - 1) : 1;
            colors[item.index] = `hsl(${Math.round(215 - 185 * ratio)} 85% 55% / ${(0.35 + 0.65 * ratio).toFixed(2)})`;
        });
        return colors;
    });

    const blameAt = (line: number): { commit: BlameCommit; index: number; start: boolean } | null => {
        const blame = props.blame;
        if (!blame) return null;
        const index = blame.lines[line];
        if (index === undefined) return null;
        return { commit: blame.commits[index], index, start: line === 0 || blame.lines[line - 1] !== index };
    };

    const DATE_LOCALES: Record<string, string> = { pt: "pt-BR", en: "en-US", it: "it-IT", jp: "ja-JP" };
    const blameDate = (time: number) => new Date(time * 1000).toLocaleDateString(DATE_LOCALES[locale()] ?? locale(), {
        day: "2-digit", month: "short", year: "2-digit",
    });

    const blameTitle = (commit: BlameCommit) => commit.uncommitted
        ? t("blame").uncommitted_hint
        : `${commit.author} <${commit.email}>\n${formatDate(new Date(commit.time * 1000).toISOString(), locale())}\n${commit.sha.slice(0, 8)} · ${commit.summary}`;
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
                                    <Show when={props.blame}>
                                        {(_) => {
                                            const info = () => blameAt(index());
                                            return (
                                                <td
                                                    class="blame-cell relative w-72 select-none border-r border-gray-200 p-0 align-top font-sans dark:border-gray-800"
                                                    classList={{
                                                        "border-t border-t-gray-200 dark:border-t-gray-700/60": !!info()?.start && index() > 0,
                                                        "bg-blue-500/[0.07] dark:bg-blue-400/[0.08]": info() !== null && hoveredCommit() === info()!.index,
                                                        "cursor-pointer": !!info() && !info()!.commit.uncommitted,
                                                    }}
                                                    title={info() ? blameTitle(info()!.commit) : undefined}
                                                    onMouseEnter={() => setHoveredCommit(info()?.index ?? null)}
                                                    onMouseLeave={() => setHoveredCommit(null)}
                                                    onClick={() => {
                                                        const commit = info()?.commit;
                                                        if (commit && !commit.uncommitted) props.onBlameClick?.(commit.sha);
                                                    }}
                                                >
                                                    <Show when={info()}>
                                                        <span class="absolute inset-y-0 left-0 w-[3px]" style={{ background: blameAge()[info()!.index] }} />
                                                    </Show>
                                                    <Show when={info()?.start}>
                                                        <div class="flex h-6 items-center gap-1.5 pl-3 pr-2 text-[11px]">
                                                            <Show when={!info()!.commit.uncommitted} fallback={
                                                                <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-[8px] text-amber-600 dark:text-amber-400">
                                                                    <i class="fa-solid fa-pen" />
                                                                </span>
                                                            }>
                                                                <img src={getGravatarUrl(info()!.commit.email, 32)} alt="" class="h-4 w-4 shrink-0 rounded-full" loading="lazy" />
                                                            </Show>
                                                            <span class="max-w-[5.5rem] shrink-0 truncate font-medium"
                                                                classList={{
                                                                    "text-amber-600 dark:text-amber-400": info()!.commit.uncommitted,
                                                                    "text-gray-700 dark:text-gray-200": !info()!.commit.uncommitted,
                                                                }}>
                                                                {info()!.commit.uncommitted ? t("blame").uncommitted : info()!.commit.author}
                                                            </span>
                                                            <span class="min-w-0 flex-1 truncate text-gray-400 dark:text-gray-500">
                                                                {info()!.commit.uncommitted ? "" : info()!.commit.summary}
                                                            </span>
                                                            <span class="shrink-0 tabular-nums text-[10px] text-gray-400 dark:text-gray-500">
                                                                {info()!.commit.uncommitted ? "" : blameDate(info()!.commit.time)}
                                                            </span>
                                                        </div>
                                                    </Show>
                                                </td>
                                            );
                                        }}
                                    </Show>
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
