import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { checkVulnerabilities } from "../../services/vulnerabilityService";
import { openBrowser } from "../../services/openService";
import {
  VulnerabilityItem,
  VulnerabilityReport,
  VulnerabilitySeverity,
} from "../../models/Vulnerability.model";

type Props = {
  open: boolean;
  repoPath: string | null;
  onClose: () => void;
};

const ECOSYSTEM_NAMES: Record<string, string> = {
  node: "Node.js (npm)",
  pnpm: "pnpm",
  yarn: "Yarn",
  dotnet: ".NET / ASP.NET Core",
  "dotnet-framework": ".NET Framework / ASP.NET",
  "classic-asp": "ASP clássico",
  ruby: "Ruby",
  rust: "Rust",
  go: "Go",
  java: "Java",
  python: "Python",
  php: "PHP",
};

const ecosystemName = (id?: string | null) => (id ? ECOSYSTEM_NAMES[id] ?? id : "");

const SEVERITY_ORDER: VulnerabilitySeverity[] = ["critical", "high", "medium", "low"];

const SEVERITY_STYLE: Record<VulnerabilitySeverity, { card: string; badge: string; dot: string }> = {
  critical: {
    card: "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200",
    badge: "bg-red-600 text-white",
    dot: "bg-red-600",
  },
  high: {
    card: "border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200",
    badge: "bg-orange-500 text-white",
    dot: "bg-orange-500",
  },
  medium: {
    card: "border-yellow-300 bg-yellow-50 text-yellow-800 dark:border-yellow-700 dark:bg-yellow-950/40 dark:text-yellow-200",
    badge: "bg-yellow-400 text-yellow-950",
    dot: "bg-yellow-400",
  },
  low: {
    card: "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200",
    badge: "bg-blue-500 text-white",
    dot: "bg-blue-500",
  },
  info: {
    card: "border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300",
    badge: "bg-gray-400 text-white",
    dot: "bg-gray-400",
  },
};

export default function VulnerabilitiesModal(props: Props) {
  const { t } = useApp();
  const tv = () => t("vulnerabilities");

  const [report, setReport] = createSignal<VulnerabilityReport | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [includeDev, setIncludeDev] = createSignal(true);
  const [filter, setFilter] = createSignal<VulnerabilitySeverity | null>(null);
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
  const [checkedAt, setCheckedAt] = createSignal<Date | null>(null);

  const severityLabel = (s: VulnerabilitySeverity) => tv()[`severity_${s}` as const];

  const run = async () => {
    const path = props.repoPath;
    if (!path) return;
    setLoading(true);
    setFailure(null);
    setFilter(null);
    setExpanded(new Set<string>());
    try {
      setReport(await checkVulnerabilities(path, includeDev()));
      setCheckedAt(new Date());
    } catch (error) {
      setReport(null);
      setFailure(String(error));
    } finally {
      setLoading(false);
    }
  };

  // Consulta sempre que o modal abre (ou o repositório muda com ele aberto).
  createEffect(on(
    () => [props.open, props.repoPath] as const,
    ([open, path]) => { if (open && path) void run(); },
  ));

  const items = createMemo(() => {
    const all = report()?.items ?? [];
    const f = filter();
    return f ? all.filter(i => i.severity === f) : all;
  });

  const toggle = (pkg: string) => {
    const next = new Set(expanded());
    next.has(pkg) ? next.delete(pkg) : next.add(pkg);
    setExpanded(next);
  };

  const statusMessage = (r: VulnerabilityReport) => {
    switch (r.status) {
      case "tool_missing":
        return { icon: "fa-solid fa-screwdriver-wrench", title: tv().tool_missing_title, text: tv().tool_missing.replace("{{tool}}", r.tool ?? "") };
      case "missing_lockfile":
        return { icon: "fa-solid fa-file-circle-question", title: tv().missing_lockfile_title, text: tv().missing_lockfile };
      case "error":
        return { icon: "fa-solid fa-circle-exclamation", title: tv().error_title, text: tv().error };
      case "unsupported":
        if (r.ecosystem) {
          return { icon: "fa-solid fa-ban", title: tv().unsupported_title, text: tv().unsupported_eco.replace("{{eco}}", ecosystemName(r.ecosystem)) };
        }
        if (r.detected.includes("classic-asp")) {
          return { icon: "fa-solid fa-ban", title: tv().unsupported_title, text: tv().classic_asp };
        }
        if (r.detected.length) {
          return {
            icon: "fa-solid fa-ban",
            title: tv().unsupported_title,
            text: tv().unsupported_eco.replace("{{eco}}", r.detected.map(ecosystemName).join(", ")),
          };
        }
        return { icon: "fa-solid fa-circle-question", title: tv().unknown_title, text: tv().unknown };
      default:
        return null;
    }
  };

  return (
    <Dialog
      open={props.open}
      title={tv().title}
      icon="fa-solid fa-shield-halved"
      width="min(820px, 92vw)"
      onClose={props.onClose}
      bodyClass="p-0"
    >
      <div class="flex flex-col text-gray-700 dark:text-gray-200" style={{ "max-height": "78vh" }}>
        {/* Barra de ações */}
        <div class="flex flex-wrap items-center gap-3 border-b border-gray-200 px-5 py-3 text-sm dark:border-gray-700">
          <Show when={report()?.tool}>
            <span class="rounded bg-gray-100 px-2 py-0.5 font-mono text-xs dark:bg-gray-700">{report()!.tool}</span>
          </Show>
          <Show when={report()?.dependencies}>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              {tv().dependencies_analyzed.replace("{{count}}", String(report()!.dependencies))}
            </span>
          </Show>
          <label class="ml-auto flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={includeDev()}
              disabled={loading()}
              onChange={e => { setIncludeDev(e.currentTarget.checked); void run(); }}
            />
            {tv().include_dev}
          </label>
          <button
            class="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            disabled={loading() || !props.repoPath}
            onClick={() => void run()}
          >
            <i class={`fa-solid fa-rotate mr-1.5 ${loading() ? "fa-spin" : ""}`}></i>
            {tv().run_again}
          </button>
        </div>

        <div class="flex-1 overflow-y-auto px-5 py-4">
          {/* Carregando */}
          <Show when={loading()}>
            <div class="flex flex-col items-center justify-center gap-3 py-16 text-gray-500 dark:text-gray-400">
              <i class="fa-solid fa-shield-halved fa-beat-fade text-3xl text-blue-500"></i>
              <span>{tv().checking}</span>
            </div>
          </Show>

          {/* Falha inesperada do comando */}
          <Show when={!loading() && failure()}>
            <div class="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              <div class="font-semibold">{tv().error_title}</div>
              <pre class="mt-2 whitespace-pre-wrap font-mono text-xs">{failure()}</pre>
            </div>
          </Show>

          <Show when={!loading() && report()}>
            {(r) => (
              <>
                {/* Status sem resultado (não suportado, ferramenta ausente, erro) */}
                <Show when={statusMessage(r())}>
                  {(msg) => (
                    <div class="flex gap-4 rounded-lg border border-gray-200 bg-gray-50 p-5 dark:border-gray-700 dark:bg-gray-900/50">
                      <i class={`${msg().icon} mt-0.5 text-2xl text-gray-400`}></i>
                      <div class="min-w-0 flex-1">
                        <div class="font-semibold text-gray-800 dark:text-white">{msg().title}</div>
                        <p class="mt-1 text-sm">{msg().text}</p>
                        <Show when={r().detail}>
                          <pre class="mt-3 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-3 font-mono text-xs dark:bg-gray-800">{r().detail}</pre>
                        </Show>
                      </div>
                    </div>
                  )}
                </Show>

                {/* Resultado */}
                <Show when={r().status === "ok"}>
                  <div class="grid grid-cols-4 gap-3">
                    <For each={SEVERITY_ORDER}>
                      {(sev) => (
                        <button
                          class={`rounded-lg border p-3 text-left transition ${SEVERITY_STYLE[sev].card} ${filter() === sev ? "ring-2 ring-offset-1 ring-current dark:ring-offset-gray-800" : "hover:brightness-95"} ${filter() && filter() !== sev ? "opacity-50" : ""}`}
                          onClick={() => setFilter(filter() === sev ? null : sev)}
                        >
                          <div class="text-2xl font-bold tabular-nums">{r().summary[sev]}</div>
                          <div class="text-xs font-medium uppercase tracking-wide">{severityLabel(sev)}</div>
                        </button>
                      )}
                    </For>
                  </div>

                  <Show
                    when={r().items.length > 0}
                    fallback={
                      <div class="flex flex-col items-center gap-2 py-12 text-green-700 dark:text-green-300">
                        <i class="fa-solid fa-circle-check text-4xl"></i>
                        <span class="font-semibold">{tv().none_found}</span>
                      </div>
                    }
                  >
                    <div class="mt-4 divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                      <For each={items()}>
                        {(item: VulnerabilityItem) => (
                          <div>
                            <button
                              class="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-700/40"
                              onClick={() => toggle(item.package)}
                            >
                              <span class={`w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-[10px] font-bold uppercase ${SEVERITY_STYLE[item.severity].badge}`}>
                                {severityLabel(item.severity)}
                              </span>
                              <span class="truncate font-mono font-semibold">{item.package}</span>
                              <span class="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                                {item.isDirect ? tv().direct : tv().transitive}
                              </span>
                              <span class="ml-auto shrink-0 text-xs">
                                <Show
                                  when={item.fixAvailable}
                                  fallback={<span class="text-gray-400">{tv().no_fix}</span>}
                                >
                                  <span class={item.fixIsBreaking ? "text-orange-600 dark:text-orange-300" : "text-green-600 dark:text-green-300"}>
                                    <i class="fa-solid fa-wrench mr-1"></i>
                                    {item.fixIsBreaking ? tv().fix_breaking : tv().fix_available}
                                  </span>
                                </Show>
                              </span>
                              <i class={`fa-solid fa-chevron-${expanded().has(item.package) ? "up" : "down"} text-xs text-gray-400`}></i>
                            </button>

                            <Show when={expanded().has(item.package)}>
                              <div class="space-y-2 bg-gray-50 px-4 py-3 text-xs dark:bg-gray-900/40">
                                <Show when={item.range}>
                                  <div><span class="text-gray-500">{tv().affected_versions}:</span> <span class="font-mono">{item.range}</span></div>
                                </Show>
                                <Show when={item.fixVersion}>
                                  <div><span class="text-gray-500">{tv().fixed_in}:</span> <span class="font-mono">{item.fixVersion}</span></div>
                                </Show>
                                <Show when={item.viaPackages.length > 0}>
                                  <div>
                                    <span class="text-gray-500">{tv().via}:</span>{" "}
                                    <span class="font-mono">{item.viaPackages.join(", ")}</span>
                                  </div>
                                </Show>
                                <For each={item.advisories}>
                                  {(adv) => (
                                    <div class="flex items-start gap-2">
                                      <span class={`mt-1 h-2 w-2 shrink-0 rounded-full ${SEVERITY_STYLE[adv.severity].dot}`}></span>
                                      <div class="min-w-0">
                                        <span class="font-medium">{adv.title || tv().advisory}</span>
                                        <Show when={adv.url}>
                                          <button
                                            class="ml-2 text-blue-600 hover:underline dark:text-blue-400"
                                            onClick={() => void openBrowser(adv.url!)}
                                          >
                                            {tv().details}
                                            <i class="fa-solid fa-arrow-up-right-from-square ml-1 text-[10px]"></i>
                                          </button>
                                        </Show>
                                      </div>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                    <p class="mt-3 text-xs text-gray-500 dark:text-gray-400">
                      <i class="fa-solid fa-lightbulb mr-1"></i>
                      {tv().fix_hint}
                    </p>
                  </Show>
                </Show>

                {/* Outros ecossistemas que o projeto tem mas não são checados ainda */}
                <Show when={r().status !== "unsupported" && r().notMapped.length > 0}>
                  <p class="mt-4 rounded-lg border border-dashed border-gray-300 p-3 text-xs text-gray-500 dark:border-gray-600 dark:text-gray-400">
                    <i class="fa-solid fa-circle-info mr-1"></i>
                    {tv().also_detected.replace("{{eco}}", r().notMapped.map(ecosystemName).join(", "))}
                  </p>
                </Show>
              </>
            )}
          </Show>
        </div>

        <Show when={checkedAt() && !loading()}>
          <div class="border-t border-gray-200 px-5 py-2 text-right text-[11px] text-gray-400 dark:border-gray-700">
            {tv().checked_at} {checkedAt()!.toLocaleTimeString()} · {tv().working_tree_hint}
          </div>
        </Show>
      </div>
    </Dialog>
  );
}
