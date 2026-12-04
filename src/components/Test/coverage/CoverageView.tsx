import { createEffect, createMemo, For, on, Show } from "solid-js";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import FileIcon from "../../ui/FileIcon";
import { useApp } from "../../../context/AppContext";
import { highlightCode } from "../../../utils/highlight";
import { openVsCode } from "../../../services/openService";
import { CoverageCounter, LineCoverage, percent } from "../../../models/Coverage.model";

const sumCounters = (items: CoverageCounter[]): CoverageCounter =>
  items.reduce((acc, c) => ({ found: acc.found + c.found, hit: acc.hit + c.hit }), { found: 0, hit: 0 });
import {
  CoverageSession,
  dismissRunIssue,
  hideTests,
  isTestFile,
  refreshCoverage,
  refreshDiff,
  selectCoverageFile,
  setCoverageBase,
  setFocusLine,
} from "./coverageStore";
import { coverageTone, formatAgo, formatPercent, lineRanges } from "./coverageFormat";

type Props = {
  session: CoverageSession;
  /** Tipo do runner ativo (para as dicas de instalação). */
  runnerKind?: string;
  canRun: boolean;
  running: boolean;
  onRun: () => void;
};

const FORMAT_LABEL: Record<string, string> = {
  lcov: "lcov",
  cobertura: "Cobertura XML",
  go: "Go coverprofile",
  jacoco: "JaCoCo XML",
  ruby: "Ruby Coverage",
};

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Dica para quando uma execução com cobertura não gerou relatório. */
const hintKey = (kind?: string) => {
  const k = (kind || "").toLowerCase();
  if (k.startsWith("ruby")) return "hint_ruby";
  if (k.startsWith("java-gradle")) return "hint_gradle";
  if (k.startsWith("java")) return "hint_maven";
  if (k === "karma/jasmine") return "hint_angular";
  if (k === "dotnet test") return "hint_dotnet";
  if (k === "gotest") return "hint_go";
  if (k === "cargo") return "hint_rust";
  return `hint_${k || "generic"}`;
};

export default function CoverageView(props: Props) {
  const { t, locale } = useApp();
  const tc = () => t("test_coverage") as unknown as Record<string, string>;
  const s = () => props.session;
  const report = () => s().result()?.report ?? null;
  const ago = (ms: number) => formatAgo(ms, locale());

  // Totais respeitando o filtro "ocultar arquivos de teste" (o mesmo da árvore).
  const visibleFiles = createMemo(() => (report()?.files ?? []).filter(f => !hideTests() || !isTestFile(f.path)));
  const totals = createMemo(() => ({
    lines: sumCounters(visibleFiles().map(f => f.lines)),
    branches: sumCounters(visibleFiles().map(f => f.branches)),
    functions: sumCounters(visibleFiles().map(f => f.functions)),
  }));
  const diffFiles = createMemo(() => (s().diff()?.files ?? []).filter(f => !hideTests() || !isTestFile(f.path)));
  const diffTotals = createMemo(() => ({
    covered: diffFiles().reduce((a, f) => a + f.covered, 0),
    instrumented: diffFiles().reduce((a, f) => a + f.instrumented, 0),
  }));

  const chooseReportFile = async () => {
    const picked = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: s().repoPath,
      filters: [{ name: tc().report_files, extensions: ["info", "lcov", "xml", "out", "txt", "json"] }],
    });
    if (typeof picked === "string" && picked) void refreshCoverage(s(), picked);
  };

  // ---- Cabeçalho -----------------------------------------------------------
  const Header = () => (
    <div class="flex flex-wrap items-center gap-3 border-b border-gray-300 bg-gray-100 px-4 py-3 dark:border-gray-700 dark:bg-gray-800/60">
      <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
        <i class="fa-solid fa-chart-pie"></i>
      </div>
      <div class="min-w-0 flex-1">
        <div class="text-sm font-bold text-gray-800 dark:text-white">{tc().title}</div>
        <Show
          when={report()}
          fallback={<div class="truncate text-[11px] text-gray-500 dark:text-gray-400">{tc().subtitle_empty}</div>}
        >
          {r => (
            <div class="flex min-w-0 items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
              <span class="shrink-0 rounded bg-gray-200 px-1.5 py-0.5 font-mono text-[10px] dark:bg-gray-700">{FORMAT_LABEL[r().format] ?? r().format}</span>
              <span class="truncate font-mono" title={r().sources.join("\n")}>
                {r().sources.length > 1 ? `${r().sources.length} ${tc().reports}` : fileName(r().sources[0] || "")}
              </span>
              <span class="shrink-0">· {ago(r().generatedAt)}</span>
            </div>
          )}
        </Show>
      </div>

      <Show when={(s().result()?.candidates.length ?? 0) > 1}>
        <select
          class="max-w-[220px] rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] dark:border-gray-600 dark:bg-gray-900"
          title={tc().choose_report}
          value=""
          onChange={e => {
            const value = e.currentTarget.value;
            if (value) void refreshCoverage(s(), value);
            e.currentTarget.value = "";
          }}
        >
          <option value="">{tc().other_reports}</option>
          <For each={s().result()?.candidates ?? []}>
            {c => (
              <option value={c.path}>
                {c.fromRun ? `★ ${FORMAT_LABEL[c.format] ?? c.format}` : c.path} · {ago(c.modified)}
              </option>
            )}
          </For>
        </select>
      </Show>

      <button
        onClick={() => void chooseReportFile()}
        title={tc().open_report}
        class="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-gray-600 shadow-sm hover:bg-gray-50 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
      >
        <i class="fa-solid fa-folder-open text-[11px]"></i>
      </button>
      <button
        onClick={() => void refreshCoverage(s())}
        disabled={s().loading()}
        title={tc().reload}
        class="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-gray-600 shadow-sm hover:bg-gray-50 disabled:opacity-50 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
      >
        <i class={`fa-solid fa-rotate text-[11px] ${s().loading() ? "fa-spin" : ""}`}></i>
      </button>
      <button
        onClick={props.onRun}
        disabled={!props.canRun || props.running}
        title={tc().run_with_coverage}
        class="flex h-8 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white shadow-sm hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <i class={`fa-solid ${props.running ? "fa-circle-notch animate-spin" : "fa-play"} text-[10px]`}></i>
        {tc().run_with_coverage}
      </button>
    </div>
  );

  // ---- Cartões de totais ---------------------------------------------------
  const StatCard = (cardProps: { label: string; icon: string; counter?: CoverageCounter | null; pct?: number | null; sub?: string; onClick?: () => void }) => {
    const pct = () => (cardProps.pct !== undefined ? cardProps.pct : percent(cardProps.counter));
    const tone = () => coverageTone(pct());
    return (
      <div
        onClick={cardProps.onClick}
        class={`rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${cardProps.onClick ? "cursor-pointer hover:border-blue-400" : ""}`}
      >
        <div class="flex items-center justify-between text-[9px] font-bold uppercase tracking-wide text-gray-400">
          <span>{cardProps.label}</span>
          <i class={`fa-solid ${cardProps.icon}`}></i>
        </div>
        <div class={`mt-1 text-xl font-black tabular-nums ${tone().text}`}>{formatPercent(pct())}</div>
        <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
          <div class={`h-full rounded-full ${tone().bar}`} style={{ width: `${pct() ?? 0}%` }}></div>
        </div>
        <div class="mt-1 truncate text-[10px] tabular-nums text-gray-500 dark:text-gray-400">
          {cardProps.sub ?? (cardProps.counter && cardProps.counter.found > 0 ? `${cardProps.counter.hit} / ${cardProps.counter.found}` : tc().not_measured)}
        </div>
      </div>
    );
  };

  const diffPct = () => {
    const d = diffTotals();
    return d.instrumented > 0 ? (d.covered / d.instrumented) * 100 : null;
  };

  const Stats = () => (
    <div class="grid grid-cols-2 gap-3 p-4 pb-0 xl:grid-cols-4">
      <StatCard label={tc().lines} icon="fa-bars-staggered" counter={totals().lines} />
      <StatCard label={tc().branches} icon="fa-code-branch" counter={totals().branches} />
      <StatCard label={tc().functions} icon="fa-cube" counter={totals().functions} />
      <StatCard
        label={tc().changed_lines}
        icon="fa-code-compare"
        pct={diffPct()}
        sub={s().diff() ? (diffTotals().instrumented > 0 ? `${diffTotals().covered} / ${diffTotals().instrumented} · ${s().diff()!.base}` : tc().no_changed_lines_short) : s().diffLoading() ? "…" : tc().not_measured}
        onClick={() => selectCoverageFile(s(), null)}
      />
    </div>
  );

  // ---- Visão geral: linhas alteradas + piores arquivos -----------------------
  const LineChip = (chip: { path: string; range: [number, number]; tone: "red" | "amber" }) => (
    <button
      onClick={() => selectCoverageFile(s(), chip.path, chip.range[0])}
      class={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
        chip.tone === "red"
          ? "bg-red-500/10 text-red-700 hover:bg-red-500/20 dark:text-red-300"
          : "bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
      }`}
    >
      {chip.range[0] === chip.range[1] ? chip.range[0] : `${chip.range[0]}–${chip.range[1]}`}
    </button>
  );

  const DiffSection = () => (
    <section class="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2.5 dark:border-gray-700">
        <i class="fa-solid fa-code-compare text-blue-500"></i>
        <span class="text-xs font-bold text-gray-800 dark:text-white">{tc().changed_lines_title}</span>
        <span class="ml-auto text-[10px] text-gray-500">{tc().compare_with}</span>
        <select
          class="max-w-[200px] rounded-md border border-gray-300 bg-white px-2 py-1 text-[11px] dark:border-gray-600 dark:bg-gray-900"
          value={s().base() ?? ""}
          onChange={e => setCoverageBase(s(), e.currentTarget.value || null)}
        >
          <option value="">{tc().base_auto}{s().bases()?.default ? ` (${s().bases()!.default})` : ""}</option>
          <For each={(s().bases()?.branches ?? []).filter(b => b !== s().bases()?.current)}>
            {b => <option value={b}>{b}</option>}
          </For>
        </select>
        <button
          onClick={() => void refreshDiff(s())}
          title={tc().reload}
          class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          <i class={`fa-solid fa-rotate text-[10px] ${s().diffLoading() ? "fa-spin" : ""}`}></i>
        </button>
      </div>

      <div class="px-4 py-3 text-xs">
        <Show when={s().diffError()}>
          <p class="text-red-600 dark:text-red-400"><i class="fa-solid fa-triangle-exclamation mr-1"></i>{s().diffError()}</p>
        </Show>
        <Show when={s().diff()}>
          {d => (
            <>
              <p class="text-gray-600 dark:text-gray-300">
                <Show
                  when={diffTotals().instrumented > 0}
                  fallback={tc().no_changed_lines.replace("{{base}}", d().base)}
                >
                  {tc().changed_summary
                    .replace("{{covered}}", String(diffTotals().covered))
                    .replace("{{total}}", String(diffTotals().instrumented))
                    .replace("{{files}}", String(d().changedFiles))
                    .replace("{{base}}", d().base)}
                </Show>
                <span class="ml-1 font-mono text-[10px] text-gray-400">({tc().merge_base} {d().mergeBase})</span>
              </p>

              <Show when={diffFiles().some(f => f.uncoveredLines.length + f.partialLines.length > 0)}>
                <div class="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                  <For each={diffFiles().filter(f => f.uncoveredLines.length + f.partialLines.length > 0)}>
                    {f => (
                      <div class="px-3 py-2">
                        <div class="flex items-center gap-2">
                          <FileIcon fileName={f.path} size={13} />
                          <button
                            onClick={() => selectCoverageFile(s(), f.path, f.uncoveredLines[0] ?? f.partialLines[0])}
                            class="min-w-0 truncate text-left font-mono text-[11px] font-semibold text-gray-700 hover:text-blue-600 hover:underline dark:text-gray-200"
                            title={f.path}
                          >
                            {f.path}
                          </button>
                          <span class={`ml-auto shrink-0 font-mono text-[10px] tabular-nums ${coverageTone(f.instrumented ? (f.covered / f.instrumented) * 100 : null).text}`}>
                            {f.covered}/{f.instrumented}
                          </span>
                        </div>
                        <div class="mt-1.5 flex flex-wrap items-center gap-1">
                          <For each={lineRanges(f.uncoveredLines)}>{r => <LineChip path={f.path} range={r} tone="red" />}</For>
                          <For each={lineRanges(f.partialLines)}>{r => <LineChip path={f.path} range={r} tone="amber" />}</For>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={d().filesWithoutData.length > 0}>
                <div class="mt-3 rounded-lg border border-dashed border-amber-400/60 bg-amber-500/5 px-3 py-2">
                  <p class="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <i class="fa-solid fa-triangle-exclamation mr-1"></i>{tc().files_without_data}
                  </p>
                  <ul class="mt-1 space-y-0.5 font-mono text-[11px] text-gray-600 dark:text-gray-300">
                    <For each={d().filesWithoutData}>{p => <li class="truncate" title={p}>{p}</li>}</For>
                  </ul>
                </div>
              </Show>
            </>
          )}
        </Show>
        <Show when={!s().diff() && !s().diffError() && s().diffLoading()}>
          <p class="text-gray-400"><i class="fa-solid fa-circle-notch animate-spin mr-1"></i>{tc().computing}</p>
        </Show>
      </div>
    </section>
  );

  const lowest = createMemo(() =>
    (report()?.files ?? [])
      .filter(f => f.lines.found > 0 && !f.missing && (!hideTests() || !isTestFile(f.path)))
      .map(f => ({ ...f, pct: percent(f.lines)! }))
      .filter(f => f.pct < 100)
      .sort((a, b) => a.pct - b.pct || b.lines.found - a.lines.found)
      .slice(0, 12),
  );

  const LowestSection = () => (
    <section class="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="flex items-center gap-2 border-b border-gray-200 px-4 py-2.5 dark:border-gray-700">
        <i class="fa-solid fa-arrow-down-wide-short text-red-500"></i>
        <span class="text-xs font-bold text-gray-800 dark:text-white">{tc().lowest_title}</span>
      </div>
      <Show when={lowest().length > 0} fallback={<p class="px-4 py-3 text-xs text-gray-500">{tc().all_covered}</p>}>
        <div class="divide-y divide-gray-100 dark:divide-gray-700">
          <For each={lowest()}>
            {f => (
              <button
                onClick={() => selectCoverageFile(s(), f.path)}
                class="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
              >
                <FileIcon fileName={f.path} size={13} />
                <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-gray-700 dark:text-gray-200" title={f.path}>{f.path}</span>
                <div class="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                  <div class={`h-full ${coverageTone(f.pct).bar}`} style={{ width: `${f.pct}%` }}></div>
                </div>
                <span class={`w-12 shrink-0 text-right font-mono text-[11px] font-bold tabular-nums ${coverageTone(f.pct).text}`}>{formatPercent(f.pct)}</span>
                <span class="w-16 shrink-0 text-right font-mono text-[10px] tabular-nums text-gray-400">{f.lines.hit}/{f.lines.found}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </section>
  );

  // ---- Arquivo com as linhas pintadas -----------------------------------------
  let codeRef: HTMLDivElement | undefined;

  const lineMap = createMemo(() => {
    const map = new Map<number, LineCoverage>();
    for (const l of s().detail()?.lineData ?? []) map.set(l.line, l);
    return map;
  });

  const diffLines = createMemo(() => {
    const path = s().selectedPath();
    const f = s().diff()?.files.find(x => x.path === path);
    return new Set([...(f?.uncoveredLines ?? []), ...(f?.partialLines ?? [])]);
  });

  const sourceLines = createMemo(() => {
    const d = s().detail();
    if (!d) return [];
    if (d.content !== null && d.content !== undefined) return d.content.replace(/\r\n?/g, "\n").split("\n");
    // Sem o arquivo: mostra só as linhas medidas.
    const last = Math.max(0, ...d.lineData.map(l => l.line));
    return Array.from({ length: last }, () => "");
  });

  const lineState = (n: number): "covered" | "uncovered" | "partial" | null => {
    const l = lineMap().get(n);
    if (!l) return null;
    if (l.hits === 0) return "uncovered";
    if (l.branchesTotal > 0 && l.branchesCovered < l.branchesTotal) return "partial";
    return "covered";
  };

  const LINE_CLASS: Record<string, string> = {
    covered: "bg-green-500/10 border-l-green-500",
    uncovered: "bg-red-500/15 border-l-red-500",
    partial: "bg-amber-500/15 border-l-amber-500",
  };

  const scrollToLine = (n: number) => {
    const el = codeRef?.querySelector<HTMLElement>(`[data-line="${n}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("coverage-flash");
    setTimeout(() => el.classList.remove("coverage-flash"), 1200);
  };

  createEffect(on([() => s().detail(), () => s().focusLine()], ([detail, line]) => {
    if (!detail) return;
    if (line) requestAnimationFrame(() => scrollToLine(line));
    else if (codeRef) codeRef.scrollTop = 0;
  }));

  const jump = (direction: 1 | -1) => {
    const lines = (s().detail()?.lineData ?? [])
      .filter(l => l.hits === 0 || (l.branchesTotal > 0 && l.branchesCovered < l.branchesTotal))
      .map(l => l.line);
    if (lines.length === 0 || !codeRef) return;
    // Linha no meio da tela como referência.
    const rows = Array.from(codeRef.querySelectorAll<HTMLElement>("[data-line]"));
    const middle = codeRef.scrollTop + codeRef.clientHeight / 2;
    const current = rows.find(r => r.offsetTop >= middle)?.dataset.line;
    const ref = current ? Number(current) : 0;
    const target = direction === 1
      ? lines.find(l => l > ref) ?? lines[0]
      : [...lines].reverse().find(l => l < ref - 1) ?? lines[lines.length - 1];
    setFocusLine(s(), null);
    scrollToLine(target);
  };

  const highlighted = (line: string, name: string) => {
    if (!line) return "​";
    try {
      return highlightCode(line, name) || escapeHtml(line);
    } catch {
      return escapeHtml(line);
    }
  };

  const FileView = () => (
    <div class="flex min-h-0 flex-1 flex-col p-4 pt-3">
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800">
          <button
            onClick={() => selectCoverageFile(s(), null)}
            title={tc().back_overview}
            class="flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-semibold text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            <i class="fa-solid fa-arrow-left text-[10px]"></i>{tc().overview}
          </button>
          <FileIcon fileName={s().selectedPath() || ""} size={14} />
          <span class="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold text-gray-700 dark:text-gray-200" title={s().selectedPath() || ""}>
            {s().selectedPath()}
          </span>
          <Show when={s().detail()}>
            {d => (
              <div class="flex items-center gap-1.5 text-[10px] font-bold tabular-nums">
                <span class={`rounded px-1.5 py-0.5 ${coverageTone(percent(d().lines)).soft} ${coverageTone(percent(d().lines)).text}`} title={tc().lines}>
                  <i class="fa-solid fa-bars-staggered mr-1"></i>{formatPercent(percent(d().lines))}
                </span>
                <Show when={d().branches.found > 0}>
                  <span class={`rounded px-1.5 py-0.5 ${coverageTone(percent(d().branches)).soft} ${coverageTone(percent(d().branches)).text}`} title={tc().branches}>
                    <i class="fa-solid fa-code-branch mr-1"></i>{formatPercent(percent(d().branches))}
                  </span>
                </Show>
                <Show when={d().functions.found > 0}>
                  <span class={`rounded px-1.5 py-0.5 ${coverageTone(percent(d().functions)).soft} ${coverageTone(percent(d().functions)).text}`} title={tc().functions}>
                    <i class="fa-solid fa-cube mr-1"></i>{formatPercent(percent(d().functions))}
                  </span>
                </Show>
              </div>
            )}
          </Show>
          <div class="flex items-center">
            <button onClick={() => jump(-1)} title={tc().prev_uncovered} class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700">
              <i class="fa-solid fa-arrow-up text-[10px]"></i>
            </button>
            <button onClick={() => jump(1)} title={tc().next_uncovered} class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700">
              <i class="fa-solid fa-arrow-down text-[10px]"></i>
            </button>
            <button
              onClick={() => void openVsCode(`${s().repoPath.replace(/[\\/]+$/, "")}/${s().selectedPath()}`)}
              title={tc().open_vscode}
              class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700"
            >
              <i class="fa-solid fa-up-right-from-square text-[10px]"></i>
            </button>
          </div>
        </div>

        <Show when={s().detail()?.stale}>
          <div class="border-b border-amber-300/50 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <i class="fa-solid fa-clock-rotate-left mr-1"></i>{tc().stale_file}
          </div>
        </Show>
        <Show when={(s().detail()?.uncoveredFunctions.length ?? 0) > 0}>
          <div class="flex flex-wrap items-center gap-1 border-b border-gray-200 px-3 py-1.5 dark:border-gray-700">
            <span class="mr-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">{tc().uncovered_functions}</span>
            <For each={s().detail()!.uncoveredFunctions.slice(0, 30)}>
              {([line, name]) => (
                <button
                  onClick={() => scrollToLine(line)}
                  class="rounded bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] text-red-700 hover:bg-red-500/20 dark:text-red-300"
                  title={`${tc().line} ${line}`}
                >
                  {name}
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show
          when={!s().detailLoading() || s().detail()}
          fallback={<div class="flex flex-1 items-center justify-center text-gray-400"><i class="fa-solid fa-circle-notch animate-spin"></i></div>}
        >
          <Show when={s().detail()?.content === null}>
            <div class="px-3 py-2 text-[11px] text-gray-500"><i class="fa-solid fa-circle-info mr-1"></i>{tc().source_unavailable}</div>
          </Show>
          <div ref={codeRef} class="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[20px]">
            <table class="w-full border-collapse">
              <tbody>
                <For each={sourceLines()}>
                  {(text, index) => {
                    const n = index() + 1;
                    const state = lineState(n);
                    const info = lineMap().get(n);
                    return (
                      <tr data-line={n} class={`border-l-[3px] ${state ? LINE_CLASS[state] : "border-l-transparent"}`}>
                        <td class="w-[1%] select-none whitespace-nowrap px-2 text-right text-[11px] text-gray-400">
                          <Show when={diffLines().has(n)}>
                            <i class="fa-solid fa-code-compare mr-1 text-[9px] text-blue-500" title={tc().changed_in_branch}></i>
                          </Show>
                          {n}
                        </td>
                        <td
                          class={`w-[1%] select-none whitespace-nowrap px-2 text-right text-[10px] tabular-nums ${
                            state === "uncovered" ? "font-bold text-red-600 dark:text-red-400" : state === "partial" ? "font-bold text-amber-600 dark:text-amber-400" : "text-gray-400"
                          }`}
                          title={info ? `${info.hits}× ${info.branchesTotal ? `· ${tc().branches}: ${info.branchesCovered}/${info.branchesTotal}` : ""}` : ""}
                        >
                          <Show when={info}>
                            {info!.branchesTotal > 0 && info!.branchesCovered < info!.branchesTotal
                              ? `${info!.branchesCovered}/${info!.branchesTotal}`
                              : `${info!.hits > 9999 ? "9k+" : info!.hits}×`}
                          </Show>
                        </td>
                        <td class="whitespace-pre pr-4 text-gray-800 dark:text-gray-200" innerHTML={highlighted(text, s().selectedPath() || "")}></td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </div>
    </div>
  );

  // ---- Estado vazio -------------------------------------------------------------
  const EmptyState = () => (
    <div class="flex flex-1 flex-col items-center justify-center p-8 text-center">
      <div class="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-2xl text-emerald-500">
        <i class="fa-solid fa-chart-pie"></i>
      </div>
      <h3 class="mt-4 text-sm font-bold text-gray-800 dark:text-white">{tc().empty_title}</h3>
      <p class="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">{tc().empty_description}</p>
      <button
        onClick={props.onRun}
        disabled={!props.canRun || props.running}
        class="mt-4 flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
      >
        <i class="fa-solid fa-play text-[10px]"></i>{tc().run_with_coverage}
      </button>
      <p class="mt-4 max-w-md text-[11px] text-gray-400">{tc().empty_searched}</p>
    </div>
  );

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <Header />

      <Show when={s().runIssue()}>
        {issue => (
          <div class="flex items-start gap-3 border-b border-amber-400/40 bg-amber-500/10 px-4 py-2.5 text-[11px] text-amber-800 dark:text-amber-200">
            <i class="fa-solid fa-triangle-exclamation mt-0.5"></i>
            <div class="min-w-0 flex-1">
              <div class="font-bold">{tc().no_report_after_run}</div>
              <div class="mt-0.5">{tc()[hintKey(issue().runnerKind)] ?? tc().hint_generic}</div>
            </div>
            <button onClick={() => dismissRunIssue(s())} class="text-amber-700/70 hover:text-amber-900 dark:text-amber-200/70">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        )}
      </Show>
      <Show when={s().error() && s().result()?.status !== "not_found"}>
        <div class="border-b border-red-400/40 bg-red-500/10 px-4 py-2 text-[11px] text-red-700 dark:text-red-300">
          <i class="fa-solid fa-circle-exclamation mr-1"></i>{s().error()}
        </div>
      </Show>

      <Show
        when={report()}
        fallback={
          <Show when={!s().loading()} fallback={<div class="flex flex-1 items-center justify-center text-gray-400"><i class="fa-solid fa-circle-notch animate-spin"></i></div>}>
            <EmptyState />
          </Show>
        }
      >
        <Stats />
        <Show
          when={s().selectedPath()}
          fallback={
            <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <DiffSection />
              <LowestSection />
            </div>
          }
        >
          <FileView />
        </Show>
      </Show>
    </div>
  );
}
