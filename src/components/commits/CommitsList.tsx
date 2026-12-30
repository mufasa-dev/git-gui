import { createEffect, createSignal, createMemo, For, on, Show, onCleanup } from "solid-js";
import { Portal } from "solid-js/web";
import ContextMenu, { ContextMenuItem } from "../ui/ContextMenu";
import Dialog from "../ui/Dialog";
import { CommitDetailsModal } from "./CommitDetailsModal";
import { Repo } from "../../models/Repo.model";
import { getCommitDetails, getCommits, getGitConfig } from "../../services/gitService";
import { buildCommitGraph } from "../../utils/commitGraph";
import { formatRelativeDate } from "../../utils/date";
import { CommitDetails } from "./CommitDetails";
import { datepicker } from "../../directives/datepicker";
import { notify } from "../../utils/notifications";
import { getGravatarUrl } from "../../services/gravatarService";
import CommitMessage from "../ui/CommitMessage";
import { formatContributorName } from "../../utils/user";
import { useApp } from "../../context/AppContext";
import CommitGraph from "./CommitGraph";
import { GitProvider } from "../../utils/gitProvider";
import { CommitActionTarget } from "./CommitActionModals";
import { cancelHistorySearch, searchHistory, type HistoryMatch } from "../../services/searchService";
import { buildSearchRegex } from "../../utils/codeSearch";
import { onUiRequest } from "../../services/commandPalette";

declare module "solid-js" {
  namespace JSX {
    interface Directives {
      datepicker: any;
    }
  }
}

type Props = {
  repo: Repo; 
  branch?: string, 
  class?: string
  provider: GitProvider;
  org: string;
  isLogged: boolean;
  onCreateTag?: (commit: { hash: string; subject: string }) => void;
  onCreateBranch?: (commit: CommitActionTarget) => void;
  onCherryPick?: (commit: CommitActionTarget) => void;
  onRevert?: (commit: CommitActionTarget) => void;
  /** Só oferecido na branch em checkout, que é a que o rebase altera. */
  onInteractiveRebase?: (commit: CommitActionTarget) => void;
}

export default function CommitsList(props: Props) {
  void datepicker;


  function commitsSignature(commits: any[]) {
    return commits.map(commit => [
      commit.hash,
      commit.date,
      commit.ref_names,
      commit.parent_hashes,
    ].join("|")).join("\u0000");
  }

  function readStoredFlag(key: string, fallback: boolean) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value === "1";
    } catch {
      return fallback;
    }
  }

  function storeFlag(key: string, value: boolean) {
    try {
      localStorage.setItem(key, value ? "1" : "0");
    } catch {
      /* ignora: preferência só de conveniência */
    }
  }

  function parseDateInput(value: string, endOfDay = false) {
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return null;

    return new Date(
      year,
      month - 1,
      day,
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    );
  }

  const [commits, setCommits] = createSignal<any[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [selectedCommit, setSelectedCommit] = createSignal<any>(null);
  const [commitDetailsHeight, setCommitDetailsHeight] = createSignal(300);
  const [resizing, setResizing] = createSignal(false);
  const [startDate, setStartDate] = createSignal("");
  const [endDate, setEndDate] = createSignal("");
  let fetchId = 0;
  let commitRequestId = 0;
  const { t, locale, isDark } = useApp();
  const datePlaceholder = createMemo(() => ({
    pt: "dd/mm/aaaa",
    en: "mm/dd/yyyy",
    it: "gg/mm/aaaa",
    jp: "yyyy/mm/dd",
  })[locale()] || "dd/mm/aaaa");
  
  // Estados para Paginação e Filtro
  const [searchTerm, setSearchTerm] = createSignal("");
  const [currentPage, setCurrentPage] = createSignal(1);
  const itemsPerPage = 40;

  const commitsOnly = createMemo(() => 
    commits().filter(c => c.is_commit)
  );

  // ---- Gráfico ----
  // Compacto: poucas raias visíveis e merges longos viram "tocos" com seta.
  const [compactGraph, setCompactGraph] = createSignal(readStoredFlag("commits.compactGraph", true));
  const [highlightMine, setHighlightMine] = createSignal(readStoredFlag("commits.highlightMine", false));
  const [myEmail, setMyEmail] = createSignal("");

  const graphRows = createMemo(() =>
    buildCommitGraph(commitsOnly(), { longEdge: compactGraph() ? 30 : 400 })
  );
  const graphRowByHash = createMemo(() => {
    const rows = graphRows();
    const map = new Map<string, (typeof rows)[number]>();
    commitsOnly().forEach((c, i) => map.set(c.hash, rows[i]));
    return map;
  });
  const maxGraphLanes = createMemo(() => (compactGraph() ? 6 : 24));

  const isMine = (c: any) => {
    const email = myEmail();
    return Boolean(email) && String(c?.email || "").toLowerCase() === email;
  };

  createEffect(() => {
    const path = props.repo.path;
    setMyEmail("");
    if (!path) return;
    getGitConfig(path, "user.email")
      .then((email) => {
        if (props.repo.path === path) setMyEmail(String(email || "").trim().toLowerCase());
      })
      .catch(() => setMyEmail(""));
  });

  // ---- Busca no conteúdo dos commits (git log -S) ----
  const [searchMode, setSearchMode] = createSignal<"commits" | "code">("commits");
  const [codeQuery, setCodeQuery] = createSignal("");
  const [codeCaseSensitive, setCodeCaseSensitive] = createSignal(false);
  const [codeRegex, setCodeRegex] = createSignal(false);
  /** Busca feita (ou em andamento); `null` = a lista mostra todos os commits. */
  const [codeSearch, setCodeSearch] = createSignal<{ query: string; pattern: RegExp | null } | null>(null);
  const [codeMatches, setCodeMatches] = createSignal<Map<string, HistoryMatch>>(new Map());
  const [codeStatus, setCodeStatus] = createSignal<"idle" | "running" | "truncated" | "cancelled">("idle");
  const [codeError, setCodeError] = createSignal("");
  let codeSearchId = 0;
  let codeInput: HTMLInputElement | undefined;

  const activeCodeSearch = () => (searchMode() === "code" ? codeSearch() : null);

  const stopCodeSearch = () => {
    if (codeStatus() !== "running") return;
    codeSearchId++;
    setCodeStatus("cancelled");
    void cancelHistorySearch().catch(() => undefined);
  };

  const clearCodeSearch = () => {
    stopCodeSearch();
    codeSearchId++;
    setCodeSearch(null);
    setCodeMatches(new Map());
    setCodeStatus("idle");
    setCodeError("");
  };

  const runCodeSearch = async () => {
    const query = codeQuery();
    const branch = (props.branch || "").replace("* ", "");
    if (!query.trim() || !branch) return;
    const id = ++codeSearchId;
    const options = { query, caseSensitive: codeCaseSensitive(), regex: codeRegex() };
    setCodeSearch({ query, pattern: buildSearchRegex({ ...options, wholeWord: false }) });
    setCodeMatches(new Map());
    setCodeError("");
    setCodeStatus("running");

    // Os commits chegam um a um; agrupa por quadro para não refazer a lista a cada um.
    let pending: HistoryMatch[] = [];
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (id !== codeSearchId || !pending.length) return;
      const next = new Map(codeMatches());
      pending.forEach((match) => next.set(match.hash, match));
      pending = [];
      setCodeMatches(next);
    };
    try {
      const outcome = await searchHistory(props.repo.path, branch, options, (match) => {
        pending.push(match);
        if (!frame) frame = requestAnimationFrame(flush);
      });
      if (id !== codeSearchId) return;
      flush();
      setCodeStatus(outcome.cancelled ? "cancelled" : outcome.truncated ? "truncated" : "idle");
    } catch (error) {
      if (id !== codeSearchId) return;
      setCodeStatus("idle");
      setCodeError(String(error));
    }
  };

  const openCodeSearch = () => {
    setSearchMode("code");
    queueMicrotask(() => codeInput?.focus());
  };

  // O resultado vale para uma branch; em outra, a lista voltaria com commits errados.
  const searchTarget = createMemo(() => `${props.repo.path}\u0000${props.branch ?? ""}`);
  createEffect(on(searchTarget, clearCodeSearch, { defer: true }));
  onCleanup(stopCodeSearch);

  onUiRequest("search-history", () => props.repo.path, ({ query, caseSensitive, regex }) => {
    openCodeSearch();
    if (!query) return;
    setCodeQuery(query);
    setCodeCaseSensitive(!!caseSensitive);
    setCodeRegex(!!regex);
    void runCodeSearch();
  });

  const codeSummary = () => {
    const count = codeMatches().size;
    const text = count === 1 ? t("history_search").found_one : t("history_search").found_many.replace("{{count}}", String(count));
    return codeStatus() === "running" ? `${t("history_search").searching} ${text}` : text;
  };
  const codeNote = () => {
    if (codeStatus() === "cancelled") return `(${t("history_search").interrupted})`;
    if (codeStatus() === "truncated") return `(${t("history_search").truncated})`;
    return "";
  };

  /** Dica de um resultado: linhas encontradas e arquivos. */
  const matchTooltip = (match: HistoryMatch) => [
    ...match.samples.map((sample) => `${sample.added ? "+" : "−"} ${sample.text}`),
    "",
    ...match.files.slice(0, 10),
    ...(match.files.length > 10 ? [`+${match.files.length - 10}`] : []),
  ].join("\n").trim();

  const selectedMatch = createMemo(() => {
    const search = activeCodeSearch();
    const match = search && selectedCommit() ? codeMatches().get(selectedCommit().hash) : undefined;
    return match ? { files: match.files, pattern: search!.pattern } : null;
  });

  const filteredCommits = createMemo(() => {
    const codeActive = !!activeCodeSearch();
    const matches = codeMatches();
    const textMode = searchMode() === "commits";
    const term = searchTerm().trim().toLowerCase();
    const start = parseDateInput(startDate());
    const end = parseDateInput(endDate(), true);

    return commitsOnly().filter(c => {
      const message = String(c.message || "").toLowerCase();
      const hash = String(c.hash || "").toLowerCase();
      const author = String(c.author || "").toLowerCase();
      if (codeActive && !matches.has(c.hash)) return false;
      const matchesText = !textMode || !term ||
        message.includes(term) ||
        hash.includes(term) ||
        author.includes(term);

      const commitTime = Date.parse(c.date);
      const hasValidCommitDate = !Number.isNaN(commitTime);
      const matchesDate = hasValidCommitDate &&
        (!start || commitTime >= start.getTime()) &&
        (!end || commitTime <= end.getTime());

      return matchesText && (!start && !end ? true : matchesDate);
    });
  });

  const loadCommits = async (
    repoPath: string | undefined,
    branchName: string | undefined,
    isNewBranch: boolean,
  ) => {
    if (!repoPath || !branchName) return;

    const myFetchId = ++fetchId;
    if (isNewBranch) setLoading(true);

    try {
      const cleanBranch = branchName.replace("* ", "");
      const res = await getCommits(repoPath, cleanBranch);

      if (myFetchId !== fetchId) return;

      if (commitsSignature(res) !== commitsSignature(commits())) {
        setCommits(res);
      }

      if (selectedCommit()) {
        const exists = res.find(c => c.hash === selectedCommit().hash);
        if (!exists && isNewBranch) {
          setSelectedCommit(null);
        }
      }
    } catch(e) {
      if (myFetchId === fetchId) {
        const errorMessage = typeof e === 'string' ? e : String(e);
        notify.error(t('error').load_commits, errorMessage);
      }
    } finally {
      if (myFetchId === fetchId) {
        setLoading(false);
      }
    }
  };

  const paginatedCommits = createMemo(() => {
    const start = (currentPage() - 1) * itemsPerPage;
    return filteredCommits().slice(start, start + itemsPerPage);
  });

  const totalPages = createMemo(() => Math.ceil(filteredCommits().length / itemsPerPage));

  // Com filtro ativo os commits não são contíguos, então só os pontos fazem sentido.
  const isFiltered = createMemo(() => filteredCommits().length !== commitsOnly().length);
  const pageGraphRows = createMemo(() => {
    const byHash = graphRowByHash();
    return paginatedCommits().map(c => byHash.get(c.hash)!).filter(Boolean);
  });
  const pageHashes = createMemo(() => paginatedCommits().map(c => c.hash));
  const myCommitsCount = createMemo(() => filteredCommits().reduce((n, c) => n + (isMine(c) ? 1 : 0), 0));

  /** Vai para o próximo (direction 1) ou anterior (-1) commit do usuário. */
  function goToMyCommit(direction: 1 | -1) {
    const list = filteredCommits();
    if (!list.length) return;
    const selectedIndex = selectedCommit()
      ? list.findIndex(c => c.hash === selectedCommit().hash)
      : -1;
    const from = selectedIndex !== -1
      ? selectedIndex
      : direction === 1
        ? (currentPage() - 1) * itemsPerPage - 1
        : currentPage() * itemsPerPage;

    for (let i = from + direction; i >= 0 && i < list.length; i += direction) {
      if (isMine(list[i])) {
        setCurrentPage(Math.floor(i / itemsPerPage) + 1);
        void selectCommit(list[i].hash);
        requestAnimationFrame(() => {
          document
            .querySelector(`[data-commit-hash="${list[i].hash}"]`)
            ?.scrollIntoView({ block: "center" });
        });
        return;
      }
    }
    notify.info(t("commits").my_commits, t("commits").no_more_mine);
  }

  createEffect(() => {
    searchTerm();
    startDate();
    endDate();
    activeCodeSearch();
    setCurrentPage(1);
  });

  async function selectCommit(hash: string) {
    if (!props.repo || !props.repo.path) return;

    const requestId = ++commitRequestId;
    try {
      const details = await getCommitDetails(props.repo.path, hash);
      if (requestId === commitRequestId) {
        setSelectedCommit({ ...details, _ts: Date.now() });
      }
    } catch (error) {
      if (requestId === commitRequestId) {
        setSelectedCommit(null);
        notify.error(t("error").load_commits, String(error));
      }
    }
  }

  let previousPath: string | undefined;
  let previousBranch: string | undefined;
  let previousRefsRevision: number | undefined;

  createEffect(() => {
    const path = props.repo.path;
    const branch = props.branch;
    const activeBranch = props.repo.activeBranch;
    const refsRevision = props.repo.refsRevision;
    const isNewRepo = previousPath === undefined || path !== previousPath;
    const isNewBranch = previousBranch === undefined || branch !== previousBranch;
    const refsChanged = previousRefsRevision !== undefined && refsRevision !== previousRefsRevision;

    if (isNewRepo) {
      // Força o descarte imediato de qualquer requisição paralela anterior
      fetchId++;
      commitRequestId++;
      setCommits([]);
      setCurrentPage(1);
      setSelectedCommit(null);

      if (branch !== activeBranch) {
        previousPath = path;
        previousBranch = branch;
        previousRefsRevision = refsRevision;
        return;
      }
    }

    if (isNewRepo || isNewBranch || refsChanged) {
      void loadCommits(path, branch || "", isNewRepo);
    }

    previousPath = path;
    previousBranch = branch;
    previousRefsRevision = refsRevision;
  });

  // ---- Menu de contexto da lista de commits ----
  const [menu, setMenu] = createSignal<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const [modalCommit, setModalCommit] = createSignal<any>(null);
  const [contextHash, setContextHash] = createSignal<string | null>(null);
  const closeMenu = () => {
    setMenu(null);
    setContextHash(null);
  };
  document.addEventListener("click", closeMenu);
  document.addEventListener("scroll", closeMenu, true);
  onCleanup(() => {
    document.removeEventListener("click", closeMenu);
    document.removeEventListener("scroll", closeMenu, true);
  });

  async function openCommitModal(hash: string) {
    try {
      const details = await getCommitDetails(props.repo.path, hash);
      setModalCommit({ ...details, _ts: Date.now() });
    } catch (error) {
      notify.error(t("error").load_commits, String(error));
    }
  }

  async function copyCommitSha(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      notify.success(t("commits").sha_copied, hash);
    } catch (error) {
      notify.error(t("error").error, String(error));
    }
  }

  function showCommitMenu(e: MouseEvent, commit: any) {
    e.preventDefault();
    e.stopPropagation();
    const target: CommitActionTarget = {
      hash: commit.hash,
      subject: commit.message,
      author: commit.author,
      parents: String(commit.parent_hashes || "").split(" ").filter(Boolean),
    };
    const items: ContextMenuItem[] = [
      { label: t("commits").view_details, icon: "fa-solid fa-circle-info", action: () => void openCommitModal(commit.hash) },
      { label: t("commits").copy_sha, icon: "fa-regular fa-copy", action: () => void copyCommitSha(commit.hash), hr: true },
    ];
    if (props.onCreateBranch) {
      items.push({ label: t("commit_actions").create_branch_here, icon: "fa-solid fa-code-branch", action: () => props.onCreateBranch?.(target) });
    }
    if (props.onCherryPick) {
      items.push({ label: t("commit_actions").cherry_pick_here, icon: "fa-solid fa-wand-magic-sparkles", action: () => props.onCherryPick?.(target) });
    }
    if (props.onRevert) {
      items.push({ label: t("commit_actions").revert_here, icon: "fa-solid fa-rotate-left", action: () => props.onRevert?.(target) });
    }
    if (props.onInteractiveRebase && props.branch === props.repo.activeBranch) {
      items.push({ label: t("rebase_i").menu, icon: "fa-solid fa-list-ol", action: () => props.onInteractiveRebase?.(target) });
    }
    if (props.onCreateTag) {
      items.push({
        label: t("tag").create,
        icon: "fa-solid fa-tag",
        action: () => props.onCreateTag?.({ hash: commit.hash, subject: commit.message }),
      });
    }
    // O ContextMenu já se reposiciona para caber na janela.
    setMenu({ x: e.clientX, y: e.clientY, items });
    setContextHash(commit.hash);
  }

  function onMouseMove(e: MouseEvent) {
    if (resizing()) {
      const newHeight = window.innerHeight - e.clientY - 20;
      setCommitDetailsHeight(Math.max(150, newHeight));
    }
  }

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pt-2 pb-2 pr-2"
         onMouseMove={onMouseMove} onMouseUp={() => setResizing(false)} onMouseLeave={() => setResizing(false)}>
      <div class="container-branch-list flex-1 min-h-0 min-w-0 overflow-hidden mb-1">
        {/* Busca, filtro de data e paginação */}
        <div class="commits-toolbar">
          <div class="commit-search flex min-w-0 flex-1 items-center gap-2">
            <i class="fas fa-search text-gray-400" aria-hidden="true" />
            <Show
              when={searchMode() === "code"}
              fallback={
                <input
                  type="search"
                  aria-label={t('commits').search_placeholder}
                  placeholder={t('commits').search_placeholder}
                  value={searchTerm()}
                  onInput={(e) => setSearchTerm(e.currentTarget.value)}
                />
              }
            >
              <input
                ref={codeInput}
                type="text"
                spellcheck={false}
                autocomplete="off"
                aria-label={t("history_search").placeholder}
                placeholder={t("history_search").placeholder}
                value={codeQuery()}
                onInput={(e) => {
                  setCodeQuery(e.currentTarget.value);
                  if (!e.currentTarget.value) clearCodeSearch();
                }}
                onKeyDown={(e) => {
                  if (e.isComposing) return;
                  if (e.key === "Enter") void runCodeSearch();
                  else if (e.key === "Escape" && codeStatus() === "running") stopCodeSearch();
                }}
              />
              <button type="button" class={`commit-graph-toggle ${codeCaseSensitive() ? "active" : ""}`} aria-pressed={codeCaseSensitive()}
                title={t("search").match_case} onClick={() => setCodeCaseSensitive((value) => !value)}>Aa</button>
              <button type="button" class={`commit-graph-toggle font-mono ${codeRegex() ? "active" : ""}`} aria-pressed={codeRegex()}
                title={t("search").use_regex} onClick={() => setCodeRegex((value) => !value)}>.*</button>
            </Show>
            <div class="flex shrink-0 rounded-lg bg-gray-200 p-0.5 dark:bg-gray-700" role="group" aria-label={t("history_search").mode}>
              <button type="button" class="rounded-md px-2 py-0.5 text-xs font-semibold" aria-pressed={searchMode() === "commits"}
                classList={{ "bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-300": searchMode() === "commits", "text-gray-500 dark:text-gray-400": searchMode() !== "commits" }}
                onClick={() => setSearchMode("commits")}>
                {t("commits").commits}
              </button>
              <button type="button" class="rounded-md px-2 py-0.5 text-xs font-semibold" aria-pressed={searchMode() === "code"} title={t("history_search").hint}
                classList={{ "bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-300": searchMode() === "code", "text-gray-500 dark:text-gray-400": searchMode() !== "code" }}
                onClick={openCodeSearch}>
                {t("history_search").code}
              </button>
            </div>
          </div>

          <div class="commit-date-filter" aria-label={`${t('common').start_date} ${t('common').to_date} ${t('common').end_date}`}>
            <label class="commit-date-field">
              <span>{t('common').start_date}</span>
              <input
                use:datepicker={{ value: startDate, onChange: setStartDate, locale, isDark, maxDate: endDate }}
                type="text"
                placeholder={datePlaceholder()}
                autocomplete="off"
              />
            </label>
            <span class="commit-date-separator">{t('common').to_date}</span>
            <label class="commit-date-field">
              <span>{t('common').end_date}</span>
              <input
                use:datepicker={{ value: endDate, onChange: setEndDate, locale, isDark, minDate: startDate }}
                type="text"
                placeholder={datePlaceholder()}
                autocomplete="off"
              />
            </label>
            <Show when={startDate() || endDate()}>
              <button
                type="button"
                onClick={() => { setStartDate(""); setEndDate(""); }}
                class="commit-clear-filter"
                title="Limpar datas"
                aria-label="Limpar datas"
              >
                <i class="fas fa-xmark" aria-hidden="true" />
              </button>
            </Show>
          </div>
        </div>

        <Show when={activeCodeSearch()}>
          <div class="flex min-w-0 items-center gap-2 px-1 pb-1 text-xs" role="status">
            <Show when={codeStatus() === "running"}>
              <i class="fa-solid fa-circle-notch animate-spin text-blue-500" aria-hidden="true"></i>
            </Show>
            <span class="min-w-0 truncate" classList={{ "text-red-600 dark:text-red-400": !!codeError() }} title={codeError() || undefined}>
              {codeError() || codeSummary()} <Show when={!codeError()}><code class="rounded bg-gray-200 px-1 dark:bg-gray-700">{activeCodeSearch()!.query}</code> {codeNote()}</Show>
            </span>
            <button type="button" class="commit-graph-toggle shrink-0" onClick={() => codeStatus() === "running" ? stopCodeSearch() : clearCodeSearch()}>
              <i class={`fa-solid ${codeStatus() === "running" ? "fa-stop" : "fa-xmark"}`} aria-hidden="true"></i>
              {codeStatus() === "running" ? t("common").stop : t("search").clear}
            </button>
          </div>
        </Show>

        <div class="commit-list-meta">
          <div class="min-w-0 truncate">
            <b class="text-green-600 dark:text-green-400">
              <i class="fas fa-code-branch mr-1" />{props.branch}
            </b>
            <span class="text-gray-500 ml-2">{t('common').showing} {paginatedCommits().length} {t('common').of} {filteredCommits().length}</span>
          </div>
          <div class="commit-graph-actions">
            <button
              type="button"
              class={`commit-graph-toggle ${compactGraph() ? "active" : ""}`}
              onClick={() => { const v = !compactGraph(); setCompactGraph(v); storeFlag("commits.compactGraph", v); }}
              title={t("commits").graph_compact_hint}
            >
              <i class={`fas ${compactGraph() ? "fa-compress" : "fa-expand"}`} aria-hidden="true" />
              <span>{t("commits").graph_compact}</span>
            </button>
            <button
              type="button"
              class={`commit-graph-toggle ${highlightMine() ? "active" : ""}`}
              disabled={!myEmail()}
              onClick={() => { const v = !highlightMine(); setHighlightMine(v); storeFlag("commits.highlightMine", v); }}
              title={myEmail() ? `${t("commits").highlight_mine} (${myEmail()})` : t("commits").no_user_email}
            >
              <i class="fas fa-user" aria-hidden="true" />
              <span>{t("commits").my_commits}</span>
              <Show when={myEmail()}>
                <span class="opacity-70">({myCommitsCount()})</span>
              </Show>
            </button>
            <Show when={highlightMine() && myCommitsCount() > 0}>
              <button
                type="button"
                class="commit-graph-toggle"
                onClick={() => goToMyCommit(-1)}
                title={t("commits").previous_mine}
                aria-label={t("commits").previous_mine}
              >
                <i class="fas fa-arrow-up" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="commit-graph-toggle"
                onClick={() => goToMyCommit(1)}
                title={t("commits").next_mine}
                aria-label={t("commits").next_mine}
              >
                <i class="fas fa-arrow-down" aria-hidden="true" />
              </button>
            </Show>
          </div>
          <div class="commit-pagination">
            <button
              type="button"
              disabled={currentPage() === 1}
              onClick={() => setCurrentPage(p => p - 1)}
              class="commit-page-button"
              aria-label={t('common').previous}
            >
              <i class="fas fa-chevron-left" aria-hidden="true" />
            </button>
            <span>{currentPage()} / {totalPages() || 1}</span>
            <button
              type="button"
              disabled={currentPage() >= totalPages()}
              onClick={() => setCurrentPage(p => p + 1)}
              class="commit-page-button"
              aria-label={t('common').next}
            >
              <i class="fas fa-chevron-right" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Lista de commits */}
        <div class="commit-list-viewport">
          <div class="commit-graph-column">
            <CommitGraph
              rows={pageGraphRows()}
              hashes={pageHashes()}
              rowHeight={35}
              maxLanes={maxGraphLanes()}
              dotsOnly={isFiltered()}
              selectedHash={selectedCommit()?.hash ?? null}
              highlightActive={highlightMine() && Boolean(myEmail())}
              isHighlighted={(index) => isMine(paginatedCommits()[index])}
            />
          </div>
          <div class="commit-rows">
            <Show when={!loading()} fallback={<div class="p-4 text-center">{t('common').loading}</div>}>
              <For each={paginatedCommits()}>
                {(c) => (
                  <div
                    class={`cm-commit-item ${
                      selectedCommit()?.hash === c.hash ? "selected" : ""
                    } ${menu() && contextHash() === c.hash ? "context-target" : ""} ${
                      isMine(c) ? "commit-mine" : highlightMine() && myEmail() ? "commit-dimmed" : ""
                    }`}
                    data-commit-hash={c.hash}
                    onClick={() => selectCommit(c.hash)}
                    onContextMenu={(e) => showCommitMenu(e, c)}
                  >
                    <div class="commit-hash-cell">{c.hash.slice(0, 7)}</div>
                    <div class="commit-message-cell">
                      <div class="commit-message-text">
                        <CommitMessage message={c.message} class="text-sm font-mono whitespace-nowrap" />
                      </div>
                      <Show when={activeCodeSearch() && codeMatches().get(c.hash)}>
                        {(match) => (
                          <span class="ml-2 flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs" title={matchTooltip(match())}>
                            <Show when={match().added > 0}><b class="text-green-600 dark:text-green-400">+{match().added}</b></Show>
                            <Show when={match().removed > 0}><b class="text-red-600 dark:text-red-400">−{match().removed}</b></Show>
                            <span class="truncate text-gray-500 dark:text-gray-400">
                              {match().files[0]?.split("/").pop()}{match().files.length > 1 ? ` +${match().files.length - 1}` : ""}
                            </span>
                          </span>
                        )}
                      </Show>
                      <div class="commit-tags">
                        <For each={(c.ref_names || "").split(",").map((ref: string) => ref.trim()).filter((ref: string) => ref.startsWith("tag: "))}>
                          {(ref) => <span class="commit-tag" title={ref.replace("tag: ", "")}>{ref.replace("tag: ", "")}</span>}
                        </For>
                      </div>
                    </div>
                    <div class="commit-author-cell">
                      <img
                        src={getGravatarUrl(c.email, 80)}
                        alt={c.author}
                        class="w-[18px] h-[18px] rounded-full shadow-sm"
                      />
                      <span class="truncate">{formatContributorName(c.author)}</span>
                    </div>
                    <div class="commit-date-cell">{formatRelativeDate(c.date, t, locale())}</div>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>

      {/* Barra de resize */}
      <div class="resize-bar-horizontal" onMouseDown={(e) => { e.preventDefault(); setResizing(true); }}></div>
      
      {/* Detalhes */}
      <div style={{ height: `${commitDetailsHeight()}px`, "min-height": "100px" }} class="overflow-auto container-branch-list p-0 mt-1">
        <CommitDetails
          commit={selectedCommit()}
          codeSearch={selectedMatch()}
          repo={props.repo}
          branch={props.branch || ""}
          selectCommit={selectCommit}
          openParent={true}
          openProfile={true}
          provider={props.provider}
          org={props.org}
          isLogged={props.isLogged}
          onCreateTag={props.onCreateTag}
          onCreateBranch={props.onCreateBranch}
          onCherryPick={props.onCherryPick}
          onRevert={props.onRevert}
        />
      </div>

      <Show when={menu()}>
        {(currentMenu) => (
          <Portal>
            <ContextMenu
              name=""
              items={currentMenu().items}
              position={{ x: currentMenu().x, y: currentMenu().y }}
              onClose={closeMenu}
            />
          </Portal>
        )}
      </Show>

      <Dialog
        open={Boolean(modalCommit())}
        title={t("commits").details}
        icon="fa-solid fa-code-commit"
        iconColor="text-purple-600 dark:text-purple-300"
        onClose={() => setModalCommit(null)}
        panelClass="-translate-y-2"
        bodyClass="p-0 h-full" width="calc(100vw - 40px)" height="calc(100vh - 150px)">
        <CommitDetailsModal
          commit={modalCommit()}
          repo={props.repo}
          branch={props.branch || ""}
          openParent={true}
          openProfile={true}
          selectCommit={openCommitModal}
          provider={props.provider}
          org={props.org}
          isLogged={props.isLogged}
          onCreateTag={props.onCreateTag}
          onCreateBranch={props.onCreateBranch}
          onCherryPick={props.onCherryPick}
          onRevert={props.onRevert}
        />
      </Dialog>
    </div>
  );
}