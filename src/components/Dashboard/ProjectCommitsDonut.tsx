import { createMemo, createSignal, For, Show } from "solid-js";
import { useApp } from "../../context/AppContext";

type ProjectSlice = {
  path: string;
  name: string;
  color: string;
  commits: any[];
};

type Period = "30" | "90" | "365" | "all";

interface Props {
  projects: ProjectSlice[];
  /** Abre a lista de commits do projeto no período selecionado. */
  openCommits?: (commits: any[]) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS: Period[] = ["30", "90", "365", "all"];

/** Donut com a participação de cada projeto nos commits do período. */
export default function ProjectCommitsDonut(props: Props) {
  const { t } = useApp();
  const md = () => t("multi_dashboard");

  const [period, setPeriod] = createSignal<Period>("90");
  const [hovered, setHovered] = createSignal<string | null>(null);

  const periodLabel = (value: Period) => ({
    "30": md().period_30d,
    "90": md().period_90d,
    "365": md().period_1y,
    "all": md().period_all,
  })[value];

  const stats = createMemo(() => {
    const since = period() === "all" ? 0 : Date.now() - Number(period()) * DAY_MS;
    const list = props.projects.map(project => {
      const commits = since
        ? project.commits.filter(commit => new Date(commit.date).getTime() >= since)
        : project.commits;
      return { ...project, periodCommits: commits, count: commits.length };
    });
    const total = list.reduce((sum, item) => sum + item.count, 0);
    return {
      total,
      items: list
        .map(item => ({ ...item, percent: total ? (item.count / total) * 100 : 0 }))
        .sort((a, b) => b.count - a.count),
    };
  });

  // Geometria do donut
  const size = 120;
  const center = size / 2;
  const strokeWidth = 14;
  const radius = center - strokeWidth / 2 - 2;
  const circumference = 2 * Math.PI * radius;
  /** Espaço entre fatias (em unidades de comprimento do arco). */
  const gap = 1.5;

  const segments = createMemo(() => {
    let offset = 0;
    const visible = stats().items.filter(item => item.count > 0);
    return visible.map(item => {
      const length = (item.percent / 100) * circumference;
      const drawn = visible.length > 1 ? Math.max(length - gap, 0.5) : length;
      const segment = { ...item, dash: `${drawn} ${circumference - drawn}`, offset: -offset };
      offset += length;
      return segment;
    });
  });

  const focused = createMemo(() => stats().items.find(item => item.path === hovered()) ?? null);

  return (
    <div class="p-1 flex h-full flex-col">
      <div class="mb-4 flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <i class="fa-solid fa-chart-pie text-xs text-blue-400"></i>
          <h3 class="truncate font-bold tracking-widest text-gray-900 dark:text-white">{md().commits_by_project}</h3>
        </div>
        <div class="flex shrink-0 rounded-lg bg-gray-200 p-0.5 dark:bg-gray-900/60">
          <For each={PERIODS}>
            {(value) => (
              <button
                class={`rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors ${
                  period() === value
                    ? "bg-white text-blue-600 shadow-sm dark:bg-gray-700 dark:text-blue-300"
                    : "text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
                }`}
                onClick={() => setPeriod(value)}
              >
                {periodLabel(value)}
              </button>
            )}
          </For>
        </div>
      </div>

      <Show
        when={stats().total > 0}
        fallback={
          <div class="flex flex-1 items-center justify-center text-xs italic text-gray-500">{md().no_commits_period}</div>
        }
      >
        <div class="flex min-h-0 flex-1 items-center gap-5">
          {/* Donut */}
          <div class="relative h-36 w-36 shrink-0">
            <svg viewBox={`0 0 ${size} ${size}`} class="h-full w-full -rotate-90">
              <circle cx={center} cy={center} r={radius} fill="transparent" stroke="currentColor"
                stroke-width={strokeWidth} class="text-gray-200 dark:text-gray-700/40" />
              <For each={segments()}>
                {(segment) => (
                  <circle
                    cx={center} cy={center} r={radius}
                    fill="transparent"
                    stroke={segment.color}
                    stroke-width={hovered() === segment.path ? strokeWidth + 4 : strokeWidth}
                    stroke-dasharray={segment.dash}
                    stroke-dashoffset={segment.offset}
                    class="cursor-pointer transition-all duration-300"
                    style={{ opacity: hovered() && hovered() !== segment.path ? 0.35 : 1 }}
                    onMouseEnter={() => setHovered(segment.path)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => props.openCommits?.(segment.periodCommits)}
                  >
                    <title>{`${segment.name}: ${segment.count} commits`}</title>
                  </circle>
                )}
              </For>
            </svg>
            <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span class="font-mono text-2xl font-black leading-none text-gray-900 dark:text-white">
                {(focused()?.count ?? stats().total).toLocaleString()}
              </span>
              <span class="mt-1 max-w-[90px] truncate text-[10px] uppercase tracking-wide text-gray-500">
                {focused() ? `${focused()!.percent.toFixed(0)}%` : t("commits").commits}
              </span>
            </div>
          </div>

          {/* Legenda */}
          <div class="flex min-w-0 flex-1 flex-col gap-1.5 self-stretch overflow-y-auto pr-1">
            <For each={stats().items}>
              {(item) => (
                <button
                  class={`flex items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors ${
                    hovered() === item.path ? "bg-gray-200 dark:bg-gray-700/60" : "hover:bg-gray-200 dark:hover:bg-gray-700/40"
                  } ${item.count === 0 ? "opacity-50" : ""}`}
                  title={item.path}
                  onMouseEnter={() => setHovered(item.path)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => item.count && props.openCommits?.(item.periodCommits)}
                >
                  <span class="h-3 w-3 shrink-0 rounded-full shadow-sm" style={{ "background-color": item.color }} />
                  <span class="min-w-0 flex-1 truncate font-bold text-gray-700 dark:text-gray-300">{item.name}</span>
                  <span class="font-mono text-gray-800 dark:text-gray-200">{item.count}</span>
                  <span class="w-9 text-right text-gray-500">{item.percent.toFixed(0)}%</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
