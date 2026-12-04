import { invoke } from "@tauri-apps/api/core";
import {
  CoverageBases,
  CoverageLoadResult,
  DiffCoverage,
  FileCoverageDetail,
} from "../models/Coverage.model";

/** Carrega o relatório mais recente (ou `reportPath`, se informado). */
export async function loadCoverage(projectPath: string, reportPath?: string): Promise<CoverageLoadResult> {
  return await invoke("load_coverage", { projectPath, reportPath: reportPath || null });
}

export async function getFileCoverage(projectPath: string, path: string): Promise<FileCoverageDetail> {
  return await invoke("get_file_coverage", { projectPath, path });
}

export async function getDiffCoverage(projectPath: string, base?: string | null): Promise<DiffCoverage> {
  return await invoke("get_diff_coverage", { projectPath, base: base || null });
}

export async function getCoverageBases(projectPath: string): Promise<CoverageBases> {
  return await invoke("get_coverage_bases", { projectPath });
}
