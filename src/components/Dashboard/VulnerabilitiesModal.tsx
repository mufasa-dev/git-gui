import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import { checkVulnerabilities } from "../../services/vulnerabilityService";
import { openBrowser } from "../../services/openService";
import {
  VulnerabilityItem,
  VulnerabilityReport,
  VulnerabilityRun,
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

/** Rótulo curto do gerenciador de pacotes, usado na lista quando há mais de um. */
const ECOSYSTEM_TAG: Record<string, string> = {
  node: "npm",
  dotnet: "NuGet",
  rust: "crates.io",
  ruby: "RubyGems",
  python: "PyPI",
  go: "Go",
};

/** Ecossistemas cuja severidade vem do OSV (a ferramenta não informa). */
const OSV_SEVERITY_ECOSYSTEMS = ["python", "go"];

const ecosystemName = (id?: string | null) => (id ? ECOSYSTEM_NAMES[id] ?? id : "");

const SEVERITY_ORDER: VulnerabilitySeverity[] = ["critical", "high", "medium", "low", "unknown"];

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
  unknown: {
    card: "border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-200",
    badge: "bg-purple-500 text-white",
    dot: "bg-purple-500",
  },
  info: {
    card: "border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300",
    badge: "bg-gray-400 text-white",
    dot: "bg-gray-400",
  },
};

type Message = { icon: string; title: string; text: string; detail?: string | null; target?: string };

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
  const itemKey = (i: VulnerabilityItem) => `${i.ecosystem}:${i.package}:${i.kind ?? ""}`;
  const kindLabel = (kind: string) =>
    (tv() as Record<string, string>)[`kind_${kind}`] ?? kind;
  /** Cards de severidade: "sem nota" só aparece quando há algum. */
  const visibleSeverities = () =>
    SEVERITY_ORDER.filter(sev => sev !== "unknown" || (report()?.summary.unknown ?? 0) > 0);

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

  const runs = () => report()?.runs ?? [];
  const okRuns = () => runs().filter(r => r.status === "ok");
  const hasNode = () => okRuns().some(r => r.ecosystem === "node");
  const okEcosystems = createMemo(() => [...new Set(okRuns().map(r => r.ecosystem))]);
  const multiEcosystem = () => okEcosystems().length > 1;

  const items = createMemo(() => {
    const all = report()?.items ?? [];
    const f = filter();
    return f ? all.filter(i => i.severity === f) : all;
  });

  const toggle = (key: string) => {
    const next = new Set(expanded());
    next.has(key) ? next.delete(key) : next.add(key);
    setExpanded(next);
  };

  /** Mensagem para uma execução que não deu certo. */
  const runMessage = (r: VulnerabilityRun): Message | null => {
    const base = { detail: r.detail, target: r.target };
    switch (r.status) {
      case "tool_missing":
        return { ...base, icon: "fa-solid fa-screwdriver-wrench", title: tv().tool_missing_title,
          text: ({
            dotnet: tv().tool_missing_dotnet,
            rust: tv().tool_missing_rust,
            ruby: tv().tool_missing_ruby,
            python: tv().tool_missing_python,
            go: tv().tool_missing_go,
          } as Record<string, string>)[r.ecosystem] ?? tv().tool_missing_node };
      case "missing_lockfile":
        return { ...base, icon: "fa-solid fa-file-circle-question", title: tv().missing_lockfile_title,
          text: ({
            rust: tv().missing_lockfile_rust,
            ruby: tv().missing_lockfile_ruby,
            python: tv().missing_lockfile_python,
          } as Record<string, string>)[r.ecosystem] ?? tv().missing_lockfile };
      case "missing_restore":
        return { ...base, icon: "fa-solid fa-box-open", title: tv().missing_restore_title, text: tv().missing_restore };
      case "outdated_tool":
        return { ...base, icon: "fa-solid fa-clock-rotate-left", title: tv().outdated_tool_title, text: tv().outdated_dotnet };
      case "unsupported":
        return { ...base, icon: "fa-solid fa-ban", title: tv().unsupported_title,
          text: tv().unsupported_eco.replace("{{eco}}", ecosystemName(r.ecosystem)) };
      case "error":
        return { ...base, icon: "fa-solid fa-circle-exclamation", title: tv().error_title, text: tv().error };
      default:
        return null;
    }
  };

  /** Mensagem geral quando nenhum ecossistema suportado foi encontrado. */
  const noRunMessage = (r: VulnerabilityReport): Message | null => {
    if (r.runs.length > 0) return null;
    if (r.detected.includes("classic-asp")) {
      return { icon: "fa-solid fa-ban", title: tv().unsupported_title, text: tv().classic_asp };
    }
    if (r.detected.includes("dotnet-framework")) {
      return { icon: "fa-solid fa-ban", title: tv().unsupported_title, text: tv().dotnet_framework };
    }
    if (r.detected.length) {
      return { icon: "fa-solid fa-ban", title: tv().unsupported_title,
        text: tv().unsupported_eco.replace("{{eco}}", r.detected.map(ecosystemName).join(", ")) };
    }
    return { icon: "fa-solid fa-circle-question", title: tv().unknown_title, text: tv().unknown };
  };

  const messages = createMemo(() => {
    const r = report();
    if (!r) return [] as Message[];
    const general = noRunMessage(r);
    if (general) return [general];
    // Pasta sem lockfile (ex.: um projeto antigo com package.json solto) não é
    // relevante quando outra análise deu certo: só avisa se nada mais rodou.
    const anyOk = r.runs.some(run => run.status === "ok");
    return r.runs
      .filter(run => !(anyOk && run.status === "missing_lockfile"))
      .map(runMessage)
      .filter((m): m is Message => m !== null);
  });

  const runLabel = (r: VulnerabilityRun) => (r.target === "." ? r.tool ?? r.ecosystem : `${r.tool ?? r.ecosystem} · ${r.target}`);

  const MessageCard = (msg: Message) => (
    <div class="flex gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-900/50">
      <i class={`${msg.icon} mt-0.5 text-xl text-gray-400`}></i>
      <div class="min-w-0 flex-1">
        <div class="font-semibold text-gray-800 dark:text-white">
          {msg.title}
          <Show when={msg.target && msg.target !== "."}>
            <span class="ml-2 font-mono text-xs font-normal text-gray-500">{msg.target}</span>
          </Show>
        </div>
        <p class="mt-1 text-sm">{msg.text}</p>
        <Show when={msg.detail}>
          <pre class="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-3 font-mono text-xs dark:bg-gray-800">{msg.detail}</pre>
        </Show>
      </div>
    </div>
  );

  return (
    <Dialog
      open={props.open}
      title={tv().title}
      icon="fa-solid fa-shield-halved"
      width="min(860px, 92vw)"
      onClose={props.onClose}
      bodyClass="p-0"
    >
      <div class="flex flex-col text-gray-700 dark:text-gray-200" style={{ "max-height": "78vh" }}>
        {/* Barra de ações */}
        <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 px-5 py-3 text-sm dark:border-gray-700">
          <For each={okRuns()}>
            {(r) => (
              <span class="rounded bg-gray-100 px-2 py-0.5 font-mono text-xs dark:bg-gray-700" title={r.target}>
                {runLabel(r)}
              </span>
            )}
          </For>
          <Show when={report()?.dependencies}>
            <span class="text-xs text-gray-500 dark:text-gray-400">
              {tv().dependencies_analyzed.replace("{{count}}", String(report()!.dependencies))}
            </span>
          </Show>
          <div class="ml-auto flex items-center gap-3">
            <Show when={hasNode()}>
              <label class="flex cursor-pointer items-center gap-2 text-xs" title={tv().include_dev_hint}>
                <input
                  type="checkbox"
                  checked={includeDev()}
                  disabled={loading()}
                  onChange={e => { setIncludeDev(e.currentTarget.checked); void run(); }}
                />
                {tv().include_dev}
              </label>
            </Show>
            <button
              class="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
              disabled={loading() || !props.repoPath}
              onClick={() => void run()}
            >
              <i class={`fa-solid fa-rotate mr-1.5 ${loading() ? "fa-spin" : ""}`}></i>
              {tv().run_again}
            </button>
          </div>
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
                {/* Execuções que não puderam rodar (ferramenta ausente, sem restore, não suportado…) */}
                <Show when={messages().length > 0}>
                  <div class="mb-4 space-y-3">
                    <For each={messages()}>{(msg) => MessageCard(msg)}</For>
                  </div>
                </Show>

                {/* Resultado */}
                <Show when={okRuns().length > 0}>
                  <div class={`grid gap-3 ${visibleSeverities().length > 4 ? "grid-cols-5" : "grid-cols-4"}`}>
                    <For each={visibleSeverities()}>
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
                              onClick={() => toggle(itemKey(item))}
                            >
                              <span class={`w-[4.75rem] shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-center text-[10px] font-bold uppercase ${SEVERITY_STYLE[item.severity].badge}`}>
                                {severityLabel(item.severity)}
                              </span>
                              <span class="truncate font-mono font-semibold">{item.package}</span>
                              <Show when={multiEcosystem()}>
                                <span class="shrink-0 rounded border border-gray-300 px-1.5 py-0.5 text-[10px] text-gray-500 dark:border-gray-600 dark:text-gray-400">
                                  {ECOSYSTEM_TAG[item.ecosystem] ?? item.ecosystem}
                                </span>
                              </Show>
                              <span class="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                                {item.isDirect ? tv().direct : tv().transitive}
                              </span>
                              <Show when={item.kind}>
                                <span class="shrink-0 rounded bg-gray-200 px-1.5 py-0.5 text-[10px] font-medium text-gray-700 dark:bg-gray-600 dark:text-gray-200">
                                  {kindLabel(item.kind!)}
                                </span>
                              </Show>
                              <Show when={item.reachable === true}>
                                <span class="shrink-0 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300" title={tv().reachable_hint}>
                                  {tv().reachable}
                                </span>
                              </Show>
                              <Show when={item.reachable === false}>
                                <span class="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500 dark:bg-gray-700 dark:text-gray-400" title={tv().reachable_hint}>
                                  {tv().not_reachable}
                                </span>
                              </Show>
                              <span class="ml-auto shrink-0 text-xs">
                                <Show when={item.fixAvailable === null && item.installedVersion}>
                                  <span class="font-mono text-gray-500 dark:text-gray-400">{item.installedVersion}</span>
                                </Show>
                                <Show when={item.fixAvailable === false}>
                                  <span class="text-gray-400">{tv().no_fix}</span>
                                </Show>
                                <Show when={item.fixAvailable === true}>
                                  <span class={item.fixIsBreaking ? "text-orange-600 dark:text-orange-300" : "text-green-600 dark:text-green-300"}>
                                    <i class="fa-solid fa-wrench mr-1"></i>
                                    {item.fixIsBreaking ? tv().fix_breaking : tv().fix_available}
                                  </span>
                                </Show>
                              </span>
                              <i class={`fa-solid fa-chevron-${expanded().has(itemKey(item)) ? "up" : "down"} text-xs text-gray-400`}></i>
                            </button>

                            <Show when={expanded().has(itemKey(item))}>
                              <div class="space-y-2 bg-gray-50 px-4 py-3 text-xs dark:bg-gray-900/40">
                                <Show when={item.installedVersion}>
                                  <div><span class="text-gray-500">{tv().installed_version}:</span> <span class="font-mono">{item.installedVersion}</span></div>
                                </Show>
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
                                <Show when={item.projects.length > 0 && (item.ecosystem === "dotnet" || item.projects.some(p => p !== "."))}>
                                  <div>
                                    <span class="text-gray-500">{tv().projects}:</span>{" "}
                                    <span class="font-mono">{item.projects.join(", ")}</span>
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
                    <div class="mt-3 space-y-1 text-xs text-gray-500 dark:text-gray-400">
                      <Show when={okEcosystems().includes("node")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint}</p>
                      </Show>
                      <Show when={okEcosystems().includes("dotnet")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint_dotnet}</p>
                      </Show>
                      <Show when={okEcosystems().includes("rust")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint_rust}</p>
                      </Show>
                      <Show when={okEcosystems().includes("ruby")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint_ruby}</p>
                      </Show>
                      <Show when={okEcosystems().includes("python")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint_python}</p>
                      </Show>
                      <Show when={okEcosystems().includes("go")}>
                        <p><i class="fa-solid fa-lightbulb mr-1"></i>{tv().fix_hint_go}</p>
                      </Show>
                      <Show when={okEcosystems().some(e => OSV_SEVERITY_ECOSYSTEMS.includes(e))}>
                        <p><i class="fa-solid fa-circle-info mr-1"></i>{tv().osv_hint}</p>
                      </Show>
                    </div>
                  </Show>
                </Show>

                {/* Projetos .NET que ficaram de fora (sem restore, packages.config…) */}
                <For each={okRuns().filter(run => (run.skipped?.length ?? 0) > 0)}>
                  {(run) => (
                    <details class="mt-4 rounded-lg border border-dashed border-amber-300 p-3 text-xs text-amber-800 dark:border-amber-700 dark:text-amber-300">
                      <summary class="cursor-pointer">
                        <i class="fa-solid fa-triangle-exclamation mr-1"></i>
                        {tv().skipped_projects.replace("{{count}}", String(run.skipped.length))}
                      </summary>
                      <p class="mt-2 text-gray-500 dark:text-gray-400">{tv().skipped_hint}</p>
                      <ul class="mt-2 space-y-0.5 font-mono text-gray-600 dark:text-gray-300">
                        <For each={run.skipped}>{(proj) => <li>{proj}</li>}</For>
                      </ul>
                    </details>
                  )}
                </For>

                {/* Outros ecossistemas que o projeto tem mas não são checados ainda */}
                <Show when={r().runs.length > 0 && r().notMapped.length > 0}>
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
