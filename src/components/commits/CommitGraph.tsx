import { For, Show, createMemo } from "solid-js";
import { GraphRow, maxLaneOf } from "../../utils/commitGraph";

interface CommitGraphProps {
  /** Linhas do gráfico já calculadas (somente as da página visível). */
  rows: GraphRow[];
  /** Hashes das linhas, na mesma ordem de `rows`. */
  hashes: string[];
  rowHeight: number;
  /** Número máximo de raias desenhadas; as excedentes vão para uma coluna agrupada. */
  maxLanes: number;
  /** Quando true (lista filtrada), desenha só os pontos, sem ligações. */
  dotsOnly?: boolean;
  selectedHash?: string | null;
  /** Retorna true para commits que devem ser destacados (ex.: meus commits). */
  isHighlighted?: (index: number) => boolean;
  highlightActive?: boolean;
}

const COLORS = [
  "#3b82f6", "#ef4444", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899",
  "#06b6d4", "#84cc16", "#f97316", "#6366f1", "#14b8a6", "#e11d48",
];
const OVERFLOW_COLOR = "#64748b";
const COL_WIDTH = 12;
const X_OFFSET = 10;

export default function CommitGraph(props: CommitGraphProps) {
  const visibleLanes = createMemo(() => {
    if (props.dotsOnly) return 1;
    return Math.min(maxLaneOf(props.rows) + 1, props.maxLanes + 1);
  });

  const hasOverflow = createMemo(() => !props.dotsOnly && maxLaneOf(props.rows) >= props.maxLanes);

  // Raias acima do limite são desenhadas todas na coluna "agrupada" (maxLanes).
  const col = (lane: number) => (props.dotsOnly ? 0 : Math.min(lane, props.maxLanes));
  const isOverflow = (lane: number) => !props.dotsOnly && lane >= props.maxLanes;
  const xOf = (lane: number) => col(lane) * COL_WIDTH + X_OFFSET;
  const colorOf = (lane: number, color: number) =>
    isOverflow(lane) ? OVERFLOW_COLOR : COLORS[color % COLORS.length];

  const svgWidth = createMemo(() => (visibleLanes() - 1) * COL_WIDTH + X_OFFSET * 2 + 6);
  const svgHeight = createMemo(() => props.rows.length * props.rowHeight);

  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    if (x1 === x2) return `M ${x1} ${y1} L ${x2} ${y2}`;
    const midY = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
  };

  return (
    <svg width={svgWidth()} height={svgHeight()} class="commit-graph-svg flex-shrink-0">
      <Show when={hasOverflow()}>
        <rect
          x={xOf(props.maxLanes) - COL_WIDTH / 2 + 1}
          y={0}
          width={COL_WIDTH - 2}
          height={svgHeight()}
          rx={4}
          class="commit-graph-overflow-band"
        >
          <title>Ramos agrupados (há mais raias abertas do que o limite do gráfico)</title>
        </rect>
      </Show>

      <For each={props.rows}>
        {(row, i) => {
          const yTop = () => i() * props.rowHeight;
          const yMid = () => yTop() + props.rowHeight / 2;
          const yBot = () => yTop() + props.rowHeight;
          const xNode = () => xOf(row.lane);
          const selected = () => props.selectedHash === props.hashes[i()];
          const highlighted = () => props.isHighlighted?.(i()) ?? false;
          const dimmed = () => props.highlightActive && !highlighted() && !selected();

          return (
            <g>
              <Show when={!props.dotsOnly}>
                <For each={row.pass}>
                  {(p) => (
                    <path
                      d={curve(xOf(p.lane), yTop(), xOf(p.lane), yBot())}
                      stroke={colorOf(p.lane, p.color)}
                      stroke-width={isOverflow(p.lane) ? 1 : 2}
                      fill="none"
                    />
                  )}
                </For>
                <For each={row.up}>
                  {(p) => (
                    <path
                      d={curve(xOf(p.lane), yTop(), xNode(), yMid())}
                      stroke={colorOf(p.lane, p.color)}
                      stroke-width={isOverflow(p.lane) ? 1 : 2}
                      fill="none"
                    />
                  )}
                </For>
                <For each={row.down}>
                  {(p) => (
                    <path
                      d={curve(xNode(), yMid(), xOf(p.lane), yBot())}
                      stroke={colorOf(p.lane, p.color)}
                      stroke-width={isOverflow(p.lane) ? 1 : 2}
                      fill="none"
                    />
                  )}
                </For>
                {/* Merge longo saindo: toco tracejado com seta para baixo */}
                <For each={row.stubDown}>
                  {(s, k) => {
                    const xs = () => xNode() + 7 + k() * 3;
                    const color = COLORS[s.color % COLORS.length];
                    return (
                      <g>
                        <title>{`Merge de ${s.target.slice(0, 7)} (mais abaixo no histórico)`}</title>
                        <path
                          d={`M ${xNode()} ${yMid()} Q ${xs()} ${yMid() + 2}, ${xs()} ${yBot() - 6}`}
                          stroke={color}
                          stroke-width="1.5"
                          stroke-dasharray="2 2"
                          fill="none"
                        />
                        <polygon
                          points={`${xs() - 2.5},${yBot() - 7} ${xs() + 2.5},${yBot() - 7} ${xs()},${yBot() - 2}`}
                          fill={color}
                        />
                      </g>
                    );
                  }}
                </For>
                {/* Merge longo chegando: toco tracejado vindo de cima */}
                <For each={row.stubUp}>
                  {(c, k) => (
                    <path
                      d={`M ${xNode() + 7 + k() * 3} ${yTop() + 3} Q ${xNode() + 7 + k() * 3} ${yMid() - 2}, ${xNode() + 3} ${yMid() - 3}`}
                      stroke={COLORS[c % COLORS.length]}
                      stroke-width="1.5"
                      stroke-dasharray="2 2"
                      fill="none"
                    />
                  )}
                </For>
              </Show>

              <Show when={selected() || (props.highlightActive && highlighted())}>
                <circle
                  cx={xNode()}
                  cy={yMid()}
                  r={7}
                  fill="none"
                  stroke={selected() ? "#22c55e" : "#facc15"}
                  stroke-width="2"
                />
              </Show>
              <circle
                cx={xNode()}
                cy={yMid()}
                r={row.isMerge ? 3 : 4}
                opacity={dimmed() ? 0.35 : 1}
                fill={isOverflow(row.lane) ? "transparent" : COLORS[row.color % COLORS.length]}
                stroke={isOverflow(row.lane) ? OVERFLOW_COLOR : "white"}
                stroke-width="1.5"
              />
            </g>
          );
        }}
      </For>
    </svg>
  );
}
