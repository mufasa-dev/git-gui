/** Configuração salva de um dashboard com vários projetos. */
export type MultiDashboardConfig = {
  id: string;
  name: string;
  /** Caminhos dos repositórios exibidos (abertos em abas ou não). */
  projects: string[];
  /**
   * Branch lida em cada projeto, chaveada pelo caminho normalizado
   * (`normalizeProjectPath`). Sem entrada = branch atual (checkout) do projeto.
   */
  branches?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
};

/** Dados carregados de um projeto para o dashboard multi-projeto. */
export type MultiDashboardProjectData = {
  path: string;
  name: string;
  status: "loading" | "ready" | "error";
  error?: string;
  /** Branch cujos dados estão sendo exibidos. */
  branch?: string;
  /** Branch em checkout no projeto (pode ser diferente de `branch`). */
  currentBranch?: string;
  branchesCount: number;
  remoteBranchesCount: number;
  localChangesCount: number;
  ahead: number;
  behind: number;
  /** Commits da branch atual, cada um marcado com `_projectPath` e `_projectName`. */
  commits: any[];
  /** true quando o limite de commits foi atingido (o total real é maior). */
  commitsCapped: boolean;
  files: { path: string; size: number }[];
  loadedAt?: number;
};
