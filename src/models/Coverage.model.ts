export interface CoverageCounter {
  found: number;
  hit: number;
}

export interface FileCoverage {
  /** Caminho relativo ao repositório, com "/". */
  path: string;
  lines: CoverageCounter;
  branches: CoverageCounter;
  functions: CoverageCounter;
  /** O arquivo não existe mais no repositório (relatório antigo ou de outra máquina). */
  missing: boolean;
}

export interface CoverageTotals {
  lines: CoverageCounter;
  branches: CoverageCounter;
  functions: CoverageCounter;
}

export interface CoverageReport {
  /** lcov | cobertura | go | jacoco | ruby */
  format: string;
  sources: string[];
  /** ms desde a época */
  generatedAt: number;
  totals: CoverageTotals;
  files: FileCoverage[];
}

export interface ReportCandidate {
  path: string;
  format: string;
  modified: number;
  /** Gerado pelo app numa execução com cobertura. */
  fromRun: boolean;
}

export interface CoverageLoadResult {
  status: "ok" | "not_found" | "error";
  report: CoverageReport | null;
  candidates: ReportCandidate[];
  detail?: string | null;
}

export interface LineCoverage {
  line: number;
  hits: number;
  branchesCovered: number;
  branchesTotal: number;
}

export interface FileCoverageDetail {
  path: string;
  lines: CoverageCounter;
  branches: CoverageCounter;
  functions: CoverageCounter;
  lineData: LineCoverage[];
  /** [linha, nome] */
  uncoveredFunctions: [number, string][];
  content: string | null;
  /** O arquivo mudou depois que o relatório foi gerado. */
  stale: boolean;
}

export interface DiffFileCoverage {
  path: string;
  changed: number;
  instrumented: number;
  covered: number;
  uncoveredLines: number[];
  partialLines: number[];
}

export interface DiffCoverage {
  base: string;
  mergeBase: string;
  changedFiles: number;
  instrumented: number;
  covered: number;
  files: DiffFileCoverage[];
  filesWithoutData: string[];
}

export interface CoverageBases {
  default: string | null;
  current: string | null;
  branches: string[];
}

/** Porcentagem (0–100) ou null quando não há o que medir. */
export const percent = (c?: CoverageCounter | null): number | null =>
  c && c.found > 0 ? (c.hit / c.found) * 100 : null;
