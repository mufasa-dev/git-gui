import { Accessor, batch, createRoot, createSignal, Setter } from "solid-js";
import {
  CoverageBases,
  CoverageLoadResult,
  DiffCoverage,
  FileCoverageDetail,
} from "../../../models/Coverage.model";
import {
  getCoverageBases,
  getDiffCoverage,
  getFileCoverage,
  loadCoverage,
} from "../../../services/coverageService";
import { registerCoverageHook } from "../testSessionStore";

/** Execução com cobertura que terminou sem gerar relatório novo. */
export interface CoverageRunIssue {
  runnerKind: string;
  finishedAt: number;
}

export interface CoverageSession {
  repoPath: string;
  result: Accessor<CoverageLoadResult | null>;
  loading: Accessor<boolean>;
  error: Accessor<string | null>;
  selectedPath: Accessor<string | null>;
  detail: Accessor<FileCoverageDetail | null>;
  detailLoading: Accessor<boolean>;
  focusLine: Accessor<number | null>;
  diff: Accessor<DiffCoverage | null>;
  diffLoading: Accessor<boolean>;
  diffError: Accessor<string | null>;
  base: Accessor<string | null>;
  bases: Accessor<CoverageBases | null>;
  search: Accessor<string>;
  setSearch: Setter<string>;
  expanded: Accessor<Set<string>>;
  setExpanded: Setter<Set<string>>;
  runIssue: Accessor<CoverageRunIssue | null>;
}

interface InternalCoverageSession extends CoverageSession {
  setResult: Setter<CoverageLoadResult | null>;
  setLoading: Setter<boolean>;
  setError: Setter<string | null>;
  setSelectedPath: Setter<string | null>;
  setDetail: Setter<FileCoverageDetail | null>;
  setDetailLoading: Setter<boolean>;
  setFocusLine: Setter<number | null>;
  setDiff: Setter<DiffCoverage | null>;
  setDiffLoading: Setter<boolean>;
  setDiffError: Setter<string | null>;
  setBase: Setter<string | null>;
  setBases: Setter<CoverageBases | null>;
  setRunIssue: Setter<CoverageRunIssue | null>;
  initialized: boolean;
  detailRequest: number;
  diffRequest: number;
}

const sessions = new Map<string, InternalCoverageSession>();

const baseKey = (repo: string) => `brook_coverage_base_${repo}`;
const HIDE_TESTS_KEY = "brook_coverage_hide_tests";

const readStorage = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeStorage = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
};

const [hideTests, setHideTestsSignal] = createSignal(readStorage(HIDE_TESTS_KEY) !== "false");
/** Esconde arquivos de teste da árvore e dos rankings (padrão: escondidos). */
export { hideTests };
export const setHideTests = (value: boolean) => {
  setHideTestsSignal(value);
  writeStorage(HIDE_TESTS_KEY, String(value));
};

const createCoverageSession = (repoPath: string): InternalCoverageSession =>
  createRoot(() => {
    const [result, setResult] = createSignal<CoverageLoadResult | null>(null);
    const [loading, setLoading] = createSignal(false);
    const [error, setError] = createSignal<string | null>(null);
    const [selectedPath, setSelectedPath] = createSignal<string | null>(null);
    const [detail, setDetail] = createSignal<FileCoverageDetail | null>(null);
    const [detailLoading, setDetailLoading] = createSignal(false);
    const [focusLine, setFocusLine] = createSignal<number | null>(null);
    const [diff, setDiff] = createSignal<DiffCoverage | null>(null);
    const [diffLoading, setDiffLoading] = createSignal(false);
    const [diffError, setDiffError] = createSignal<string | null>(null);
    const [base, setBase] = createSignal<string | null>(readStorage(baseKey(repoPath)));
    const [bases, setBases] = createSignal<CoverageBases | null>(null);
    const [search, setSearch] = createSignal("");
    const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
    const [runIssue, setRunIssue] = createSignal<CoverageRunIssue | null>(null);
    return {
      repoPath,
      result, setResult,
      loading, setLoading,
      error, setError,
      selectedPath, setSelectedPath,
      detail, setDetail,
      detailLoading, setDetailLoading,
      focusLine, setFocusLine,
      diff, setDiff,
      diffLoading, setDiffLoading,
      diffError, setDiffError,
      base, setBase,
      bases, setBases,
      search, setSearch,
      expanded, setExpanded,
      runIssue, setRunIssue,
      initialized: false,
      detailRequest: 0,
      diffRequest: 0,
    };
  });

const internal = (s: CoverageSession) => s as InternalCoverageSession;

export const getCoverageSession = (repoPath: string): CoverageSession => {
  let s = sessions.get(repoPath);
  if (!s) {
    s = createCoverageSession(repoPath);
    sessions.set(repoPath, s);
  }
  return s;
};

/** Primeira abertura da aba de cobertura: procura relatórios existentes. */
export const ensureCoverageLoaded = (session: CoverageSession) => {
  const s = internal(session);
  if (s.initialized) return;
  s.initialized = true;
  void refreshCoverage(s);
  void getCoverageBases(s.repoPath).then(s.setBases).catch(() => s.setBases(null));
};

export const refreshCoverage = async (session: CoverageSession, reportPath?: string) => {
  const s = internal(session);
  batch(() => {
    s.setLoading(true);
    s.setError(null);
  });
  try {
    const result = await loadCoverage(s.repoPath, reportPath);
    batch(() => {
      s.setResult(result);
      if (result.status === "error") s.setError(result.detail || "error");
    });
    if (result.status === "ok") {
      const selected = s.selectedPath();
      if (selected && result.report?.files.some(f => f.path === selected)) {
        void loadDetail(s, selected);
      } else if (selected) {
        batch(() => {
          s.setSelectedPath(null);
          s.setDetail(null);
        });
      }
      void refreshDiff(s);
    } else {
      batch(() => {
        s.setDetail(null);
        s.setDiff(null);
      });
    }
    return result;
  } catch (error) {
    s.setError(String(error));
    return null;
  } finally {
    s.setLoading(false);
  }
};

const loadDetail = async (s: InternalCoverageSession, path: string) => {
  const request = ++s.detailRequest;
  s.setDetailLoading(true);
  try {
    const detail = await getFileCoverage(s.repoPath, path);
    if (request === s.detailRequest) s.setDetail(detail);
  } catch (error) {
    if (request === s.detailRequest) {
      s.setDetail(null);
      s.setError(String(error));
    }
  } finally {
    if (request === s.detailRequest) s.setDetailLoading(false);
  }
};

/** Abre um arquivo (opcionalmente rolando até uma linha). `null` volta para a visão geral. */
export const selectCoverageFile = (session: CoverageSession, path: string | null, line?: number) => {
  const s = internal(session);
  batch(() => {
    s.setSelectedPath(path);
    s.setFocusLine(line ?? null);
    if (!path) s.setDetail(null);
  });
  if (path) {
    // Expande as pastas até o arquivo, para ele aparecer na árvore.
    const parts = path.split("/");
    s.setExpanded(prev => {
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
    if (s.detail()?.path !== path) void loadDetail(s, path);
  }
};

export const setFocusLine = (session: CoverageSession, line: number | null) => internal(session).setFocusLine(line);

export const refreshDiff = async (session: CoverageSession) => {
  const s = internal(session);
  if (s.result()?.status !== "ok") return;
  const request = ++s.diffRequest;
  batch(() => {
    s.setDiffLoading(true);
    s.setDiffError(null);
  });
  try {
    const diff = await getDiffCoverage(s.repoPath, s.base());
    if (request === s.diffRequest) s.setDiff(diff);
  } catch (error) {
    if (request === s.diffRequest) {
      batch(() => {
        s.setDiff(null);
        s.setDiffError(String(error));
      });
    }
  } finally {
    if (request === s.diffRequest) s.setDiffLoading(false);
  }
};

export const setCoverageBase = (session: CoverageSession, base: string | null) => {
  const s = internal(session);
  s.setBase(base);
  writeStorage(baseKey(s.repoPath), base);
  void refreshDiff(s);
};

export const dismissRunIssue = (session: CoverageSession) => internal(session).setRunIssue(null);

/**
 * Chamado pela store de testes quando uma execução com cobertura termina.
 * Recarrega o relatório e avisa se nada novo foi gerado (ferramenta ausente etc.).
 */
export const onCoverageRunFinished = async (repoPath: string, runnerKind: string, startedAt: number) => {
  const s = internal(getCoverageSession(repoPath));
  s.initialized = true;
  s.setRunIssue(null);
  const result = await refreshCoverage(s);
  const fresh = result?.status === "ok" && (result.report?.generatedAt ?? 0) >= startedAt - 5000;
  if (!fresh) s.setRunIssue({ runnerKind, finishedAt: Date.now() });
  if (!s.bases()) void getCoverageBases(repoPath).then(s.setBases).catch(() => undefined);
};

registerCoverageHook((repoPath, runnerKind, startedAt) => {
  void onCoverageRunFinished(repoPath, runnerKind, startedAt);
});

// ---------------------------------------------------------------------------
// Árvore de arquivos
// ---------------------------------------------------------------------------

const TEST_PATTERNS = [
  /(^|\/)(tests?|specs?|__tests__|testing)\//i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /_test\.(go|py|rb)$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /_spec\.rb$/i,
  /(^|\/)[^/]+\.Tests?\//,
  /Tests?\.(cs|java|kt)$/,
];

export const isTestFile = (path: string) => TEST_PATTERNS.some(re => re.test(path));

export interface TreeNode {
  name: string;
  /** Caminho completo (pasta ou arquivo). */
  path: string;
  isFile: boolean;
  lines: { found: number; hit: number };
  missing?: boolean;
  children: TreeNode[];
}

/** Monta a árvore de pastas com totais agregados; pastas com um único filho são compactadas. */
export const buildTree = (files: { path: string; lines: { found: number; hit: number }; missing: boolean }[]): TreeNode[] => {
  const root: TreeNode = { name: "", path: "", isFile: false, lines: { found: 0, hit: 0 }, children: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    node.lines.found += file.lines.found;
    node.lines.hit += file.lines.hit;
    for (let i = 0; i < parts.length; i++) {
      const isFile = i === parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");
      let child = node.children.find(c => c.name === parts[i] && c.isFile === isFile);
      if (!child) {
        child = { name: parts[i], path, isFile, lines: { found: 0, hit: 0 }, children: [], missing: isFile ? file.missing : undefined };
        node.children.push(child);
      }
      child.lines.found += file.lines.found;
      child.lines.hit += file.lines.hit;
      node = child;
    }
  }
  const compact = (node: TreeNode): TreeNode => {
    node.children = node.children.map(compact);
    node.children.sort((a, b) => Number(a.isFile) - Number(b.isFile) || a.name.localeCompare(b.name));
    if (!node.isFile && node.children.length === 1 && !node.children[0].isFile && node.name) {
      const only = node.children[0];
      return { ...only, name: `${node.name}/${only.name}` };
    }
    return node;
  };
  return compact(root).children;
};
