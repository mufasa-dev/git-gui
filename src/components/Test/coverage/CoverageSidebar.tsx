import { createEffect, createMemo, For, on, Show } from "solid-js";
import FileIcon from "../../ui/FileIcon";
import { useApp } from "../../../context/AppContext";
import { percent } from "../../../models/Coverage.model";
import {
  buildTree,
  CoverageSession,
  hideTests,
  isTestFile,
  selectCoverageFile,
  setHideTests,
  TreeNode,
} from "./coverageStore";
import { coverageTone, formatPercent } from "./coverageFormat";

type Props = { session: CoverageSession };

/** Busca e filtro, dentro do cabeçalho da barra lateral da aba de Testes. */
export function CoverageSidebarControls(props: Props) {
  const { t } = useApp();
  const tc = () => t("test_coverage") as unknown as Record<string, string>;
  return (
    <div class="mt-2 space-y-2">
      <div class="relative">
        <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-[10px] opacity-50"></i>
        <input
          type="text"
          placeholder={tc().search_files}
          value={props.session.search()}
          onInput={e => props.session.setSearch(e.currentTarget.value)}
          class="w-full rounded-md border border-gray-300 bg-white py-1.5 pl-8 pr-3 text-[11px] focus:outline-none focus:ring-1 focus:ring-blue-500 dark:border-gray-700 dark:bg-gray-900"
        />
      </div>
      <label class="flex cursor-pointer items-center gap-2 text-[10px] font-semibold text-gray-500 dark:text-gray-400">
        <input type="checkbox" checked={hideTests()} onChange={e => setHideTests(e.currentTarget.checked)} />
        {tc().hide_test_files}
      </label>
    </div>
  );
}

/** Árvore de arquivos com a % de linhas cobertas. */
export default function CoverageSidebar(props: Props) {
  const { t } = useApp();
  const tc = () => t("test_coverage") as unknown as Record<string, string>;
  const s = () => props.session;

  const files = createMemo(() => {
    const report = s().result()?.report;
    if (!report) return [];
    const query = s().search().trim().toLowerCase();
    return report.files.filter(f =>
      (!hideTests() || !isTestFile(f.path)) && (!query || f.path.toLowerCase().includes(query)),
    );
  });

  const tree = createMemo(() => buildTree(files()));
  const searching = () => s().search().trim().length > 0;

  // Projeto pequeno: abre todas as pastas ao carregar um relatório.
  createEffect(on(() => s().result()?.report, report => {
    if (!report || report.files.length > 40 || s().expanded().size > 0) return;
    const dirs = new Set<string>();
    const walk = (nodes: TreeNode[]) => nodes.forEach(n => { if (!n.isFile) { dirs.add(n.path); walk(n.children); } });
    walk(tree());
    s().setExpanded(dirs);
  }));

  const toggle = (path: string) =>
    s().setExpanded(prev => {
      const next = new Set(prev);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });

  const Node = (nodeProps: { node: TreeNode; depth: number }) => {
    const node = nodeProps.node;
    const pct = percent(node.lines);
    const open = () => searching() || s().expanded().has(node.path);
    const selected = () => s().selectedPath() === node.path;
    return (
      <>
        <div
          onClick={() => (node.isFile ? selectCoverageFile(s(), node.path) : toggle(node.path))}
          title={node.path}
          class={`group flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-xs transition-colors ${
            selected()
              ? "bg-blue-500 text-white"
              : "hover:bg-gray-200/80 dark:hover:bg-gray-800"
          }`}
          style={{ "padding-left": `${6 + nodeProps.depth * 12}px` }}
        >
          <Show
            when={node.isFile}
            fallback={<i class={`fa-solid fa-chevron-${open() ? "down" : "right"} w-3 text-[9px] text-gray-400`}></i>}
          >
            <FileIcon fileName={node.name} size={13} />
          </Show>
          <span class={`min-w-0 flex-1 truncate ${node.isFile ? "" : "font-semibold"} ${node.missing ? "line-through opacity-50" : ""}`}>
            {node.name}
          </span>
          <span class={`shrink-0 font-mono text-[10px] tabular-nums ${selected() ? "text-white" : coverageTone(pct).text}`}>
            {formatPercent(pct)}
          </span>
        </div>
        <Show when={!node.isFile && open()}>
          <For each={node.children}>{child => <Node node={child} depth={nodeProps.depth + 1} />}</For>
        </Show>
      </>
    );
  };

  const total = () => {
    const sum = files().reduce((acc, f) => ({ found: acc.found + f.lines.found, hit: acc.hit + f.lines.hit }), { found: 0, hit: 0 });
    return percent(sum);
  };

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center justify-between px-3 pb-1 pt-2">
        <span class="text-[9px] font-black uppercase tracking-[0.16em] text-gray-400">{tc().files}</span>
        <span class={`text-[10px] font-bold tabular-nums ${coverageTone(total()).text}`}>
          {files().length} · {formatPercent(total())}
        </span>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        <Show
          when={files().length > 0}
          fallback={
            <div class="px-3 py-6 text-center text-[11px] text-gray-400">
              <Show when={s().result()?.report} fallback={tc().no_report_short}>
                {tc().no_files_match}
              </Show>
            </div>
          }
        >
          <For each={tree()}>{node => <Node node={node} depth={0} />}</For>
        </Show>
      </div>
    </div>
  );
}
