export type Diff = {
    diff: string;
    oldFile?: string;
    newFile?: string;
    size?: number;
    lineCount?: number | null;
    isBinary?: boolean;
    isPreviewable?: boolean;
    truncated?: boolean;
    hasConflict?: boolean;
    /** Diff mostrado em páginas: há mais linhas além de `shownLines`. */
    hasMore?: boolean;
    shownLines?: number;
    /** Total de linhas do diff (mínimo, quando `totalExact` é false). */
    totalLines?: number;
    totalExact?: boolean;
    /** Limite de linhas usado nesta resposta. */
    maxLines?: number;
    reason?: string;
    lineEndingOnly?: boolean;
    eol?: { index: string; worktree: string } | null;
}