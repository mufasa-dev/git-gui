//! Cobertura de testes.
//!
//! Lê os relatórios que as ferramentas de cada linguagem geram e os converte
//! num modelo único (por arquivo: linhas, branches e funções):
//!
//! | Formato            | Quem gera                                             |
//! |--------------------|-------------------------------------------------------|
//! | lcov               | Vitest, Jest, Karma (Angular), cargo-llvm-cov         |
//! | Cobertura XML      | coverlet (.NET), coverage.py (Python)                 |
//! | perfil do Go       | `go test -coverprofile`                               |
//! | JaCoCo XML         | Maven / Gradle                                        |
//! | JSON do Ruby       | módulo `Coverage` (script nosso) e SimpleCov          |
//!
//! Os runners de teste (`run_*_tests` com `coverage = true`) gravam os
//! relatórios numa pasta temporária por repositório (`coverage_dir`), para não
//! sujar o `git status`. O .NET é a exceção: o coverlet grava em `TestResults/`.
//! Relatórios gerados por fora (ex.: `coverage/lcov.info`) também são achados.
//!
//! O relatório carregado fica em memória por repositório: a árvore de arquivos
//! recebe só os totais e o detalhe linha a linha é pedido por arquivo.

use crate::utils::git_command;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

pub const JACOCO_VERSION: &str = "0.8.12";
const MAX_SOURCE_BYTES: u64 = 2 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Modelo
// ---------------------------------------------------------------------------

#[derive(Debug, Default, Clone, Copy, Serialize, PartialEq)]
pub struct Counter {
    pub found: u64,
    pub hit: u64,
}

impl Counter {
    fn add(&mut self, other: Counter) {
        self.found += other.found;
        self.hit += other.hit;
    }
}

/// Dados de um arquivo. As listas por linha ficam fora do JSON da árvore.
#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCoverage {
    /// Caminho relativo ao repositório, com "/".
    pub path: String,
    pub lines: Counter,
    pub branches: Counter,
    pub functions: Counter,
    /// O arquivo não foi encontrado no repositório (relatório antigo ou de outra máquina).
    pub missing: bool,
    #[serde(skip)]
    pub line_hits: BTreeMap<u32, u64>,
    /// linha -> (branches cobertas, total)
    #[serde(skip)]
    pub branch_lines: BTreeMap<u32, (u32, u32)>,
    /// (linha, nome, execuções)
    #[serde(skip)]
    pub function_list: Vec<(u32, String, u64)>,
}

impl FileCoverage {
    fn new(path: String) -> Self {
        Self { path, ..Default::default() }
    }

    /// Recalcula os contadores a partir das listas (quando o formato não traz totais).
    fn recount(&mut self) {
        self.lines = Counter {
            found: self.line_hits.len() as u64,
            hit: self.line_hits.values().filter(|h| **h > 0).count() as u64,
        };
        self.branches = self.branch_lines.values().fold(Counter::default(), |mut c, (cov, total)| {
            c.found += *total as u64;
            c.hit += (*cov).min(*total) as u64;
            c
        });
        if !self.function_list.is_empty() {
            self.functions = Counter {
                found: self.function_list.len() as u64,
                hit: self.function_list.iter().filter(|f| f.2 > 0).count() as u64,
            };
        }
    }

    /// Junta outro registro do mesmo arquivo (ex.: duas classes, dois módulos).
    fn merge(&mut self, other: FileCoverage) {
        for (line, hits) in other.line_hits {
            let entry = self.line_hits.entry(line).or_insert(0);
            *entry = (*entry).max(hits);
        }
        for (line, (cov, total)) in other.branch_lines {
            let entry = self.branch_lines.entry(line).or_insert((0, 0));
            entry.1 = entry.1.max(total);
            entry.0 = entry.0.max(cov);
        }
        for f in other.function_list {
            match self.function_list.iter_mut().find(|e| e.0 == f.0 && e.1 == f.1) {
                Some(existing) => existing.2 = existing.2.max(f.2),
                None => self.function_list.push(f),
            }
        }
    }
}

#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageTotals {
    pub lines: Counter,
    pub branches: Counter,
    pub functions: Counter,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageReport {
    /// lcov | cobertura | go | jacoco | ruby
    pub format: String,
    /// Relatório(s) lidos, relativos ao repositório quando estão dentro dele.
    pub sources: Vec<String>,
    /// Data do relatório mais novo (ms desde a época).
    pub generated_at: u64,
    pub totals: CoverageTotals,
    pub files: Vec<FileCoverage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportCandidate {
    pub path: String,
    pub format: String,
    pub modified: u64,
    /// Gerado pelo app numa execução com cobertura (pasta temporária).
    pub from_run: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageLoadResult {
    /// ok | not_found | error
    pub status: String,
    pub report: Option<CoverageReport>,
    pub candidates: Vec<ReportCandidate>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineCoverage {
    pub line: u32,
    pub hits: u64,
    pub branches_covered: u32,
    pub branches_total: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCoverageDetail {
    pub path: String,
    pub lines: Counter,
    pub branches: Counter,
    pub functions: Counter,
    pub line_data: Vec<LineCoverage>,
    pub uncovered_functions: Vec<(u32, String)>,
    /// Conteúdo atual do arquivo (None se não existe, é binário ou grande demais).
    pub content: Option<String>,
    /// O arquivo mudou depois que o relatório foi gerado (as linhas podem não bater).
    pub stale: bool,
}

// ---------------------------------------------------------------------------
// Utilidades de caminho
// ---------------------------------------------------------------------------

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn slash(path: &str) -> String {
    path.replace('\\', "/")
}

fn strip_dot(path: &str) -> &str {
    path.trim_start_matches("./")
}

/// Converte um caminho do relatório (absoluto ou relativo a `base`) em relativo ao repositório.
fn to_repo_relative(root: &Path, base: Option<&Path>, raw: &str) -> String {
    let raw = slash(raw.trim());
    let root_s = slash(&root.to_string_lossy()).trim_end_matches('/').to_string();
    let lower = raw.to_lowercase();
    let root_lower = root_s.to_lowercase();

    // Absoluto dentro do repositório (Windows: comparação sem diferenciar maiúsculas).
    if lower.starts_with(&(root_lower.clone() + "/")) {
        return raw[root_s.len() + 1..].to_string();
    }
    let is_absolute = raw.starts_with('/') || raw.chars().nth(1) == Some(':');
    if !is_absolute {
        if let Some(base) = base {
            let joined = base.join(&raw);
            let joined_s = slash(&joined.to_string_lossy());
            if joined_s.to_lowercase().starts_with(&(root_lower + "/")) {
                return normalize_dots(&joined_s[root_s.len() + 1..]);
            }
        }
        return normalize_dots(strip_dot(&raw));
    }
    raw
}

/// Resolve "a/./b/../c" -> "a/c".
fn normalize_dots(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

const SKIP_SCAN: &[&str] = &[
    "node_modules", ".git", "target", "vendor", ".venv", "venv", "dist", ".angular", ".next", "bin", "obj",
    "__pycache__", ".gradle", "build",
];

// ---------------------------------------------------------------------------
// XML mínimo (Cobertura e JaCoCo são gerados por máquina e bem comportados)
// ---------------------------------------------------------------------------

struct Tag<'a> {
    name: &'a str,
    closing: bool,
    self_closing: bool,
    attrs: HashMap<&'a str, String>,
}

fn xml_unescape(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn xml_tags(xml: &str) -> Vec<Tag<'_>> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static ATTR: OnceLock<Regex> = OnceLock::new();
    let tag_re = TAG.get_or_init(|| Regex::new(r#"<(/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(/?)>"#).unwrap());
    let attr_re = ATTR.get_or_init(|| Regex::new(r#"([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
    tag_re
        .captures_iter(xml)
        .map(|c| {
            let attrs = attr_re
                .captures_iter(c.get(3).map(|m| m.as_str()).unwrap_or(""))
                .map(|a| {
                    let key = a.get(1).unwrap().as_str();
                    let value = a.get(2).or_else(|| a.get(3)).map(|m| m.as_str()).unwrap_or("");
                    (key, xml_unescape(value))
                })
                .collect();
            Tag {
                name: c.get(2).unwrap().as_str(),
                closing: !c[1].is_empty(),
                self_closing: !c[4].is_empty(),
                attrs,
            }
        })
        .collect()
}

/// Texto entre `<source>` e `</source>` (diretórios-base do Cobertura).
fn xml_texts(xml: &str, tag: &str) -> Vec<String> {
    let re = Regex::new(&format!(r"<{tag}>([^<]*)</{tag}>")).unwrap();
    re.captures_iter(xml).map(|c| xml_unescape(c[1].trim())).collect()
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

/// Resolve um caminho relativo tentando cada pasta-base; fica com a primeira em que o arquivo existe.
fn resolve_with_bases(root: &Path, bases: &[&Path], raw: &str) -> String {
    let options: Vec<String> = bases.iter().map(|b| to_repo_relative(root, Some(b), raw)).collect();
    options
        .iter()
        .find(|rel| root.join(rel).exists())
        .or(options.first())
        .cloned()
        .unwrap_or_else(|| to_repo_relative(root, None, raw))
}

/// lcov (`SF:`, `DA:`, `BRDA:`, `FN:`/`FNDA:` …). `bases` resolvem caminhos relativos.
pub fn parse_lcov(content: &str, root: &Path, bases: &[&Path]) -> Vec<FileCoverage> {
    let mut files = Vec::new();
    let mut current: Option<FileCoverage> = None;
    let mut fn_lines: HashMap<String, u32> = HashMap::new();
    let mut fn_hits: HashMap<String, u64> = HashMap::new();
    let mut declared = (None::<Counter>, None::<Counter>, None::<Counter>);

    for raw in content.lines() {
        let line = raw.trim();
        if let Some(path) = line.strip_prefix("SF:") {
            current = Some(FileCoverage::new(resolve_with_bases(root, bases, path)));
            fn_lines.clear();
            fn_hits.clear();
            declared = (None, None, None);
            continue;
        }
        let Some(file) = current.as_mut() else { continue };
        if line == "end_of_record" {
            let mut file = current.take().unwrap();
            let mut fns: Vec<(u32, String, u64)> = fn_lines
                .iter()
                .map(|(name, l)| (*l, name.clone(), fn_hits.get(name).copied().unwrap_or(0)))
                .collect();
            fns.sort();
            file.function_list = fns;
            file.recount();
            // Sem detalhe por linha (raro): usa os totais declarados.
            if file.line_hits.is_empty() {
                if let Some(c) = declared.0 {
                    file.lines = c;
                }
            }
            if file.branch_lines.is_empty() {
                if let Some(c) = declared.1 {
                    file.branches = c;
                }
            }
            if file.function_list.is_empty() {
                if let Some(c) = declared.2 {
                    file.functions = c;
                }
            }
            files.push(file);
            continue;
        }
        let (key, value) = line.split_once(':').unwrap_or((line, ""));
        let parts: Vec<&str> = value.split(',').collect();
        match key {
            "DA" if parts.len() >= 2 => {
                if let (Ok(l), Ok(h)) = (parts[0].parse::<u32>(), parts[1].trim().parse::<f64>()) {
                    let entry = file.line_hits.entry(l).or_insert(0);
                    *entry = (*entry).max(h.max(0.0) as u64);
                }
            }
            "BRDA" if parts.len() >= 4 => {
                if let Ok(l) = parts[0].parse::<u32>() {
                    let taken = parts[3].trim();
                    let entry = file.branch_lines.entry(l).or_insert((0, 0));
                    entry.1 += 1;
                    if taken != "-" && taken.parse::<f64>().map(|t| t > 0.0).unwrap_or(false) {
                        entry.0 += 1;
                    }
                }
            }
            "FN" if parts.len() >= 2 => {
                // FN:<linha>,<nome> (o nome pode ter vírgulas); lcov 2: FN:<início>,<fim>,<nome>
                if let Ok(l) = parts[0].parse::<u32>() {
                    let name = if parts.len() >= 3 && parts[1].parse::<u32>().is_ok() {
                        parts[2..].join(",")
                    } else {
                        parts[1..].join(",")
                    };
                    fn_lines.insert(name, l);
                }
            }
            "FNDA" if parts.len() >= 2 => {
                if let Ok(h) = parts[0].parse::<f64>() {
                    let name = parts[1..].join(",");
                    let entry = fn_hits.entry(name).or_insert(0);
                    *entry = (*entry).max(h.max(0.0) as u64);
                }
            }
            "LF" | "LH" | "BRF" | "BRH" | "FNF" | "FNH" => {
                let n = value.trim().parse::<u64>().unwrap_or(0);
                let slot = match key {
                    "LF" | "LH" => &mut declared.0,
                    "BRF" | "BRH" => &mut declared.1,
                    _ => &mut declared.2,
                };
                let c = slot.get_or_insert(Counter::default());
                if key.ends_with('F') {
                    c.found = n;
                } else {
                    c.hit = n;
                }
            }
            _ => {}
        }
    }
    files
}

/// Cobertura XML (coverlet, coverage.py, istanbul "cobertura").
pub fn parse_cobertura(xml: &str, root: &Path, report_dir: &Path) -> Vec<FileCoverage> {
    let sources: Vec<PathBuf> = xml_texts(xml, "source")
        .into_iter()
        .filter(|s| !s.is_empty())
        .map(|s| {
            let p = PathBuf::from(&s);
            if p.is_absolute() || s.chars().nth(1) == Some(':') { p } else { report_dir.join(p) }
        })
        .collect();

    let mut by_file: BTreeMap<String, FileCoverage> = BTreeMap::new();
    let mut current: Option<String> = None;
    let mut in_methods = 0usize;
    let mut method: Option<(String, u32, u64)> = None; // nome, primeira linha, maior hits

    for tag in xml_tags(xml) {
        match (tag.name, tag.closing) {
            ("class", false) => {
                let filename = tag.attrs.get("filename").cloned().unwrap_or_default();
                // O caminho do arquivo é relativo a um dos <source>; usa o primeiro que existir.
                let resolved = sources
                    .iter()
                    .map(|s| s.join(&filename))
                    .find(|p| p.exists())
                    .map(|p| to_repo_relative(root, None, &p.to_string_lossy()))
                    .unwrap_or_else(|| to_repo_relative(root, sources.first().map(|p| p.as_path()).or(Some(report_dir)), &filename));
                by_file.entry(resolved.clone()).or_insert_with(|| FileCoverage::new(resolved.clone()));
                current = Some(resolved);
                if tag.self_closing {
                    current = None;
                }
            }
            ("class", true) => current = None,
            ("methods", false) if !tag.self_closing => in_methods += 1,
            ("methods", true) => in_methods = in_methods.saturating_sub(1),
            ("method", false) => {
                let name = tag.attrs.get("name").cloned().unwrap_or_default();
                method = Some((name, 0, 0));
            }
            ("method", true) => {
                if let (Some(path), Some((name, line, hits))) = (current.as_ref(), method.take()) {
                    if let Some(file) = by_file.get_mut(path) {
                        file.function_list.push((line, name, hits));
                    }
                }
            }
            ("line", false) => {
                let Some(path) = current.as_ref() else { continue };
                let number = tag.attrs.get("number").and_then(|n| n.parse::<u32>().ok());
                let hits = tag.attrs.get("hits").and_then(|h| h.parse::<f64>().ok()).unwrap_or(0.0).max(0.0) as u64;
                let Some(number) = number else { continue };
                if in_methods > 0 {
                    // Linhas dentro de <methods> repetem as da classe: só servem para a função.
                    if let Some(m) = method.as_mut() {
                        if m.1 == 0 || number < m.1 {
                            m.1 = number;
                        }
                        m.2 = m.2.max(hits);
                    }
                    continue;
                }
                let file = by_file.get_mut(path).unwrap();
                let entry = file.line_hits.entry(number).or_insert(0);
                *entry = (*entry).max(hits);
                if tag.attrs.get("branch").map(|b| b == "true").unwrap_or(false) {
                    // condition-coverage="50% (1/2)"
                    if let Some(cc) = tag.attrs.get("condition-coverage") {
                        if let Some((cov, total)) = cc
                            .split('(')
                            .nth(1)
                            .and_then(|s| s.trim_end_matches(')').split_once('/'))
                            .and_then(|(a, b)| Some((a.trim().parse::<u32>().ok()?, b.trim().parse::<u32>().ok()?)))
                        {
                            let e = file.branch_lines.entry(number).or_insert((0, 0));
                            e.0 = e.0.max(cov);
                            e.1 = e.1.max(total);
                        }
                    }
                }
            }
            _ => {}
        }
    }

    by_file
        .into_values()
        .map(|mut f| {
            // Métodos repetidos (classes parciais/aninhadas) contam uma vez.
            f.function_list.sort();
            f.function_list.dedup_by(|a, b| a.0 == b.0 && a.1 == b.1 && {
                b.2 = b.2.max(a.2);
                true
            });
            f.recount();
            f
        })
        .collect()
}

/// Perfil do `go test -coverprofile` (`arquivo.go:l.c,l.c stmts count`).
pub fn parse_go_profile(content: &str, root: &Path, modules: &[(String, String)]) -> Vec<FileCoverage> {
    // Blocos repetidos (vários pacotes com -coverpkg) contam uma vez, com o maior valor.
    let mut blocks: BTreeMap<(String, u32, u32, u32, u32), (u64, u64)> = BTreeMap::new();
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("mode:") {
            continue;
        }
        let Some((location, rest)) = line.rsplit_once(':').and_then(|(file, pos)| {
            let mut it = pos.split_whitespace();
            let range = it.next()?;
            let stmts = it.next()?.parse::<u64>().ok()?;
            let count = it.next()?.parse::<u64>().ok()?;
            Some(((file.to_string(), range.to_string()), (stmts, count)))
        }) else {
            continue;
        };
        let (file, range) = location;
        let nums: Vec<u32> = range.split(|c| c == '.' || c == ',').filter_map(|n| n.parse().ok()).collect();
        if nums.len() != 4 {
            continue;
        }
        let key = (file, nums[0], nums[1], nums[2], nums[3]);
        let entry = blocks.entry(key).or_insert((rest.0, 0));
        entry.1 = entry.1.max(rest.1);
    }

    let mut by_file: BTreeMap<String, FileCoverage> = BTreeMap::new();
    let mut stmts: BTreeMap<String, Counter> = BTreeMap::new();
    for ((import_path, start, _, end, _), (n, count)) in blocks {
        let path = go_import_to_repo(&import_path, root, modules);
        let file = by_file.entry(path.clone()).or_insert_with(|| FileCoverage::new(path.clone()));
        for l in start..=end.max(start) {
            let entry = file.line_hits.entry(l).or_insert(0);
            *entry = (*entry).max(count);
        }
        let c = stmts.entry(path).or_default();
        c.found += n;
        if count > 0 {
            c.hit += n;
        }
    }
    by_file
        .into_values()
        .map(|mut f| {
            f.recount();
            // O Go mede statements: é esse o % que o `go test -cover` mostra.
            if let Some(c) = stmts.get(&f.path) {
                f.lines = *c;
            }
            f
        })
        .collect()
}

/// "example.com/app/pkg/x.go" -> "pkg/x.go" usando os go.mod do repositório.
fn go_import_to_repo(import_path: &str, root: &Path, modules: &[(String, String)]) -> String {
    let mut best: Option<(&str, &str)> = None;
    for (module, dir) in modules {
        if import_path == module || import_path.starts_with(&(module.clone() + "/")) {
            if best.map(|(m, _)| module.len() > m.len()).unwrap_or(true) {
                best = Some((module, dir));
            }
        }
    }
    match best {
        Some((module, dir)) => {
            let rest = import_path[module.len()..].trim_start_matches('/');
            normalize_dots(&format!("{dir}/{rest}"))
        }
        None => to_repo_relative(root, None, import_path),
    }
}

/// Módulos Go do repositório: (caminho do módulo, pasta relativa).
fn go_modules(root: &Path) -> Vec<(String, String)> {
    let mut modules = Vec::new();
    let walker = WalkDir::new(root).max_depth(4).into_iter().filter_entry(|e| {
        e.depth() == 0 || !e.file_type().is_dir() || !SKIP_SCAN.contains(&e.file_name().to_string_lossy().as_ref())
    });
    for entry in walker.filter_map(Result::ok) {
        if entry.file_name() != "go.mod" {
            continue;
        }
        let content = fs::read_to_string(entry.path()).unwrap_or_default();
        if let Some(module) = content.lines().find_map(|l| l.trim().strip_prefix("module ")) {
            let dir = entry
                .path()
                .parent()
                .and_then(|p| p.strip_prefix(root).ok())
                .map(|p| slash(&p.to_string_lossy()))
                .unwrap_or_default();
            modules.push((module.trim().trim_matches('"').to_string(), dir));
        }
    }
    modules
}

/// JaCoCo XML. Os arquivos vêm como pacote + nome; o caminho real é achado no repositório.
pub fn parse_jacoco(xml: &str, root: &Path, index: &SourceIndex) -> Vec<FileCoverage> {
    let mut files = Vec::new();
    let mut package = String::new();
    let mut current: Option<FileCoverage> = None;
    let mut in_class = 0usize;
    // Métodos por arquivo de origem (a <class> diz em qual sourcefile está).
    let mut methods_by_source: HashMap<String, Vec<(u32, String, u64)>> = HashMap::new();
    let mut class_source = String::new();
    let mut pending_method: Option<(u32, String)> = None;

    for tag in xml_tags(xml) {
        match (tag.name, tag.closing) {
            ("package", false) => {
                package = tag.attrs.get("name").cloned().unwrap_or_default();
                methods_by_source.clear();
            }
            ("class", false) if !tag.self_closing => {
                in_class += 1;
                class_source = tag.attrs.get("sourcefilename").cloned().unwrap_or_default();
            }
            ("class", true) => in_class = in_class.saturating_sub(1),
            ("method", false) => {
                let line = tag.attrs.get("line").and_then(|l| l.parse().ok()).unwrap_or(0);
                pending_method = Some((line, tag.attrs.get("name").cloned().unwrap_or_default()));
            }
            ("counter", false) if in_class > 0 => {
                // <counter type="METHOD"> dentro de <method>: diz se o método rodou.
                if tag.attrs.get("type").map(|t| t == "METHOD").unwrap_or(false) {
                    if let Some((line, name)) = pending_method.take() {
                        let covered = tag.attrs.get("covered").and_then(|c| c.parse::<u64>().ok()).unwrap_or(0);
                        if name != "<clinit>" {
                            methods_by_source.entry(class_source.clone()).or_default().push((line, name, covered));
                        }
                    }
                }
            }
            ("sourcefile", false) => {
                let name = tag.attrs.get("name").cloned().unwrap_or_default();
                let wanted = if package.is_empty() { name.clone() } else { format!("{package}/{name}") };
                let path = index.find_suffix(&wanted).unwrap_or_else(|| to_repo_relative(root, None, &wanted));
                let mut file = FileCoverage::new(path);
                file.function_list = methods_by_source.remove(&name).unwrap_or_default();
                current = Some(file);
            }
            ("sourcefile", true) => {
                if let Some(mut file) = current.take() {
                    file.recount();
                    files.push(file);
                }
            }
            ("line", false) => {
                let Some(file) = current.as_mut() else { continue };
                let get = |k: &str| tag.attrs.get(k).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
                let Some(nr) = tag.attrs.get("nr").and_then(|v| v.parse::<u32>().ok()) else { continue };
                let (ci, mb, cb) = (get("ci"), get("mb"), get("cb"));
                file.line_hits.insert(nr, ci);
                if mb + cb > 0 {
                    file.branch_lines.insert(nr, (cb as u32, (mb + cb) as u32));
                }
            }
            _ => {}
        }
    }
    files
}

/// Linhas de um arquivo no formato do Ruby: array com `null` (não executável) ou contagem.
fn ruby_lines(value: &Value) -> BTreeMap<u32, u64> {
    let arr = value.get("lines").unwrap_or(value).as_array().cloned().unwrap_or_default();
    arr.iter()
        .enumerate()
        .filter_map(|(i, v)| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)).map(|h| (i as u32 + 1, h)))
        .collect()
}

/// JSON do módulo `Coverage` (nosso script) e `.resultset.json` do SimpleCov.
pub fn parse_ruby_json(json: &Value, root: &Path) -> Vec<FileCoverage> {
    static BRANCH_KEY: OnceLock<Regex> = OnceLock::new();
    let branch_re = BRANCH_KEY.get_or_init(|| Regex::new(r"^\[:?\w+,\s*\d+,\s*(\d+),").unwrap());

    // SimpleCov: {"RSpec": {"coverage": {...}}, "Minitest": {...}}; nosso: {"files": {...}}
    let mut maps: Vec<&serde_json::Map<String, Value>> = Vec::new();
    if let Some(files) = json.get("files").and_then(Value::as_object) {
        maps.push(files);
    } else if let Some(obj) = json.as_object() {
        for run in obj.values() {
            if let Some(cov) = run.get("coverage").and_then(Value::as_object) {
                maps.push(cov);
            }
        }
    }

    let mut by_file: BTreeMap<String, FileCoverage> = BTreeMap::new();
    for map in maps {
        for (path, data) in map {
            let rel = to_repo_relative(root, None, path);
            let mut file = FileCoverage::new(rel.clone());
            file.line_hits = ruby_lines(data);
            // Nosso formato: "branches": [[linha, hits], ...]
            if let Some(list) = data.get("branches").and_then(Value::as_array) {
                for b in list {
                    if let (Some(l), Some(h)) = (b.get(0).and_then(Value::as_u64), b.get(1).and_then(Value::as_u64)) {
                        let e = file.branch_lines.entry(l as u32).or_insert((0, 0));
                        e.1 += 1;
                        if h > 0 {
                            e.0 += 1;
                        }
                    }
                }
            } else if let Some(obj) = data.get("branches").and_then(Value::as_object) {
                // SimpleCov: {"[:if, 0, 3, ...]": {"[:then, 1, 4, ...]": 1, ...}}
                for (cond, arms) in obj {
                    let line = branch_re.captures(cond).and_then(|c| c[1].parse::<u32>().ok());
                    let Some(line) = line else { continue };
                    for hits in arms.as_object().into_iter().flat_map(|a| a.values()) {
                        let e = file.branch_lines.entry(line).or_insert((0, 0));
                        e.1 += 1;
                        if hits.as_u64().unwrap_or(0) > 0 {
                            e.0 += 1;
                        }
                    }
                }
            }
            if let Some(list) = data.get("methods").and_then(Value::as_array) {
                for m in list {
                    if let (Some(l), Some(n), Some(h)) = (
                        m.get(0).and_then(Value::as_u64),
                        m.get(1).and_then(Value::as_str),
                        m.get(2).and_then(Value::as_u64),
                    ) {
                        file.function_list.push((l as u32, n.to_string(), h));
                    }
                }
            }
            match by_file.get_mut(&rel) {
                Some(existing) => existing.merge(file),
                None => {
                    by_file.insert(rel, file);
                }
            }
        }
    }
    by_file
        .into_values()
        .map(|mut f| {
            f.recount();
            f
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Índice de arquivos do repositório (para JaCoCo e para marcar arquivos ausentes)
// ---------------------------------------------------------------------------

pub struct SourceIndex {
    files: Vec<String>,
}

impl SourceIndex {
    pub fn build(root: &Path) -> Self {
        let mut files = Vec::new();
        let walker = WalkDir::new(root).max_depth(14).into_iter().filter_entry(|e| {
            e.depth() == 0 || !e.file_type().is_dir() || !SKIP_SCAN.contains(&e.file_name().to_string_lossy().as_ref())
        });
        for entry in walker.filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
            if let Ok(rel) = entry.path().strip_prefix(root) {
                files.push(slash(&rel.to_string_lossy()));
            }
        }
        Self { files }
    }

    pub fn find_suffix(&self, suffix: &str) -> Option<String> {
        let wanted = format!("/{}", suffix.trim_start_matches('/'));
        self.files
            .iter()
            .filter(|f| f.ends_with(&wanted) || f.as_str() == suffix)
            // Prefere src/main sobre src/test e caminhos mais curtos.
            .min_by_key(|f| (f.contains("/test/"), f.len()))
            .cloned()
    }
}

// ---------------------------------------------------------------------------
// Descoberta de relatórios
// ---------------------------------------------------------------------------

/// Pasta temporária onde as execuções com cobertura deste repositório gravam os relatórios.
pub fn coverage_dir(project_path: &str, kind: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    slash(project_path).to_lowercase().trim_end_matches('/').hash(&mut hasher);
    std::env::temp_dir()
        .join("devbrook-coverage")
        .join(format!("{:016x}", hasher.finish()))
        .join(kind.replace(['/', '\\', ':'], "-"))
}

/// Limpa e recria a pasta de cobertura antes de uma execução.
pub fn prepare_coverage_dir(project_path: &str, kind: &str) -> PathBuf {
    let dir = coverage_dir(project_path, kind);
    let _ = fs::remove_dir_all(&dir);
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Caminho para usar em linha de comando/variável de ambiente (sempre com "/").
pub fn cli_path(path: &Path) -> String {
    slash(&path.to_string_lossy())
}

/// Identifica o formato de um arquivo de relatório pelo nome e, se preciso, pelo conteúdo.
pub fn detect_format(path: &Path) -> Option<&'static str> {
    let name = path.file_name()?.to_string_lossy().to_lowercase();
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if name == "lcov.info" || ext == "lcov" || name.ends_with(".lcov.info") {
        return Some("lcov");
    }
    if name == ".resultset.json" || name == "ruby-coverage.json" {
        return Some("ruby");
    }
    if ext == "xml" {
        let head: String = fs::read_to_string(path).ok()?.chars().take(4000).collect();
        if head.contains("<report") && (head.contains("jacoco") || head.contains("<sessioninfo") || head.contains("JACOCO")) {
            return Some("jacoco");
        }
        if head.contains("<coverage") && (head.contains("line-rate") || head.contains("lines-valid")) {
            return Some("cobertura");
        }
        return None;
    }
    if ["out", "txt", "cov", "coverprofile", "profile"].contains(&ext.as_str()) || name == "coverage" {
        let first = fs::read_to_string(path).ok()?.lines().next()?.to_string();
        if first.starts_with("mode:") {
            return Some("go");
        }
    }
    None
}

/// Pastas percorridas na busca de relatórios. `target/` e `build/` são enormes:
/// delas só interessam `target/site` (JaCoCo do Maven), `target/llvm-cov*` e `build/reports`.
fn scan_dir_allowed(root: &Path, dir: &Path) -> bool {
    let Ok(rel) = dir.strip_prefix(root) else { return true };
    let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
    let Some(last) = parts.last() else { return true };
    if SKIP_SCAN.contains(&last.as_str()) && last != "target" && last != "build" {
        return false;
    }
    for (i, part) in parts.iter().enumerate() {
        let next = parts.get(i + 1).map(String::as_str);
        match (part.as_str(), next) {
            ("target", Some(n)) if n != "site" && !n.starts_with("llvm-cov") => return false,
            ("build", Some(n)) if n != "reports" => return false,
            _ => {}
        }
    }
    true
}

fn is_report_name(name: &str) -> bool {
    let n = name.to_lowercase();
    n == "lcov.info"
        || n.ends_with(".lcov")
        || n == "coverage.cobertura.xml"
        || n == "cobertura.xml"
        || n == "cobertura-coverage.xml"
        || n == "coverage.xml"
        || n == "jacoco.xml"
        || n == "jacocotestreport.xml"
        || n == ".resultset.json"
        || n == "coverage.out"
        || n == "cover.out"
        || n == "coverage.txt"
        || n == "c.out"
        || n.ends_with(".coverprofile")
}

/// Relatórios encontrados: os das execuções do app (pasta temporária) e os do repositório.
pub fn find_reports(project_path: &str) -> Vec<ReportCandidate> {
    let root = Path::new(project_path);
    let mut found = Vec::new();

    // 1. Execuções com cobertura feitas pelo app.
    let run_root = coverage_dir(project_path, "x").parent().map(Path::to_path_buf);
    if let Some(run_root) = run_root.filter(|p| p.exists()) {
        for entry in WalkDir::new(&run_root).max_depth(6).into_iter().filter_map(Result::ok) {
            if entry.file_type().is_file() {
                if let Some(format) = detect_format(entry.path()) {
                    found.push(ReportCandidate {
                        path: cli_path(entry.path()),
                        format: format.into(),
                        modified: modified_ms(entry.path()),
                        from_run: true,
                    });
                }
            }
        }
    }

    // 2. Relatórios dentro do repositório (inclui TestResults/ do .NET e coverage/ do JS).
    let walker = WalkDir::new(root).max_depth(9).into_iter().filter_entry(|e| {
        e.depth() == 0 || !e.file_type().is_dir() || scan_dir_allowed(root, e.path())
    });
    for entry in walker.filter_map(Result::ok) {
        if !entry.file_type().is_file() || !is_report_name(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let rel = entry.path().strip_prefix(root).map(|p| slash(&p.to_string_lossy())).unwrap_or_default();
        if let Some(format) = detect_format(entry.path()) {
            found.push(ReportCandidate {
                path: rel,
                format: format.into(),
                modified: modified_ms(entry.path()),
                from_run: false,
            });
        }
    }

    found.sort_by(|a, b| b.modified.cmp(&a.modified));
    found
}

/// Relatórios que devem ser lidos juntos: do mesmo formato e da mesma execução
/// (ex.: um jacoco.xml por módulo, um coverage.cobertura.xml por projeto de teste).
fn group_latest(candidates: &[ReportCandidate]) -> Vec<ReportCandidate> {
    let Some(first) = candidates.first() else { return Vec::new() };
    // Vale o mais novo; outros do mesmo formato gerados até 10 min antes entram juntos
    // (projetos de teste rodam um depois do outro). Do .NET, um por pasta TestResults.
    let window = 10 * 60 * 1000;
    let mut seen_dirs: BTreeSet<String> = BTreeSet::new();
    candidates
        .iter()
        .filter(|c| c.format == first.format && c.from_run == first.from_run && first.modified.saturating_sub(c.modified) <= window)
        .filter(|c| {
            // Do mesmo projeto .NET só o mais novo (cada execução cria TestResults/<guid>/).
            let key = if c.path.starts_with("TestResults/") {
                String::new()
            } else {
                c.path.split("/TestResults/").next().unwrap_or(&c.path).to_string()
            };
            if c.path.contains("/TestResults/") || c.path.starts_with("TestResults/") {
                seen_dirs.insert(key)
            } else {
                true
            }
        })
        .cloned()
        .collect()
}

fn absolute(project_path: &str, path: &str) -> PathBuf {
    let p = PathBuf::from(path);
    if p.is_absolute() || path.chars().nth(1) == Some(':') {
        p
    } else {
        Path::new(project_path).join(p)
    }
}

/// Lê e junta um ou mais relatórios do mesmo formato.
pub fn parse_reports(project_path: &str, reports: &[ReportCandidate]) -> Result<CoverageReport, String> {
    let root = Path::new(project_path);
    let format = reports.first().map(|r| r.format.clone()).ok_or("nenhum relatório")?;
    let index = SourceIndex::build(root);
    let modules = if format == "go" { go_modules(root) } else { Vec::new() };

    let mut by_file: BTreeMap<String, FileCoverage> = BTreeMap::new();
    for report in reports {
        let path = absolute(project_path, &report.path);
        let content = fs::read_to_string(&path).map_err(|e| format!("{}: {e}", report.path))?;
        let report_dir = path.parent().unwrap_or(root).to_path_buf();
        let files = match report.format.as_str() {
            // lcov com caminho relativo: relativo à pasta de onde o teste rodou (a raiz).
            // Caminhos relativos no lcov costumam ser relativos à pasta onde o teste rodou.
            "lcov" => parse_lcov(&content, root, &[root, &report_dir]),
            "cobertura" => parse_cobertura(&content, root, &report_dir),
            "go" => parse_go_profile(&content, root, &modules),
            "jacoco" => parse_jacoco(&content, root, &index),
            "ruby" => {
                let json: Value = serde_json::from_str(&content).map_err(|e| format!("{}: {e}", report.path))?;
                parse_ruby_json(&json, root)
            }
            other => return Err(format!("formato desconhecido: {other}")),
        };
        for file in files {
            match by_file.get_mut(&file.path) {
                Some(existing) => {
                    existing.merge(file);
                    existing.recount();
                }
                None => {
                    by_file.insert(file.path.clone(), file);
                }
            }
        }
    }

    let known: BTreeSet<String> = index.files.iter().map(|f| f.to_lowercase()).collect();
    let mut totals = CoverageTotals::default();
    let mut files: Vec<FileCoverage> = by_file
        .into_values()
        .filter(|f| !f.path.is_empty() && f.lines.found + f.branches.found + f.functions.found > 0)
        .map(|mut f| {
            f.missing = !known.contains(&f.path.to_lowercase());
            f
        })
        .collect();
    // Arquivos fora do repositório (dependências, código gerado em temp) não entram.
    files.retain(|f| !(f.missing && (f.path.starts_with('/') || f.path.chars().nth(1) == Some(':'))));
    for f in &files {
        totals.lines.add(f.lines);
        totals.branches.add(f.branches);
        totals.functions.add(f.functions);
    }

    Ok(CoverageReport {
        format,
        sources: reports.iter().map(|r| r.path.clone()).collect(),
        generated_at: reports.iter().map(|r| r.modified).max().unwrap_or(0),
        totals,
        files,
    })
}

// ---------------------------------------------------------------------------
// Cache por repositório
// ---------------------------------------------------------------------------

fn cache() -> &'static Mutex<HashMap<String, CoverageReport>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CoverageReport>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(project_path: &str) -> String {
    slash(project_path).to_lowercase().trim_end_matches('/').to_string()
}

fn cached(project_path: &str) -> Result<CoverageReport, String> {
    cache()
        .lock()
        .map_err(|_| "cache de cobertura indisponível".to_string())?
        .get(&cache_key(project_path))
        .cloned()
        .ok_or_else(|| "Nenhum relatório de cobertura carregado".to_string())
}

pub fn load(project_path: &str, report_path: Option<&str>) -> CoverageLoadResult {
    let candidates = find_reports(project_path);
    let chosen: Vec<ReportCandidate> = match report_path.filter(|p| !p.is_empty()) {
        Some(path) => {
            let abs = absolute(project_path, path);
            match detect_format(&abs) {
                Some(format) => vec![ReportCandidate {
                    path: path.to_string(),
                    format: format.into(),
                    modified: modified_ms(&abs),
                    from_run: false,
                }],
                None => {
                    return CoverageLoadResult {
                        status: "error".into(),
                        report: None,
                        candidates,
                        detail: Some(format!("Formato de relatório não reconhecido: {path}")),
                    }
                }
            }
        }
        None => group_latest(&candidates),
    };

    if chosen.is_empty() {
        return CoverageLoadResult { status: "not_found".into(), report: None, candidates, detail: None };
    }

    match parse_reports(project_path, &chosen) {
        Ok(report) => {
            if let Ok(mut map) = cache().lock() {
                map.insert(cache_key(project_path), report.clone());
            }
            CoverageLoadResult { status: "ok".into(), report: Some(report), candidates, detail: None }
        }
        Err(error) => CoverageLoadResult { status: "error".into(), report: None, candidates, detail: Some(error) },
    }
}

#[tauri::command]
pub async fn load_coverage(project_path: String, report_path: Option<String>) -> Result<CoverageLoadResult, String> {
    tauri::async_runtime::spawn_blocking(move || load(&project_path, report_path.as_deref()))
        .await
        .map_err(|e| e.to_string())
}

pub fn file_detail(project_path: &str, path: &str) -> Result<FileCoverageDetail, String> {
    let report = cached(project_path)?;
    let file = report
        .files
        .iter()
        .find(|f| f.path == path)
        .ok_or_else(|| format!("Arquivo sem dados de cobertura: {path}"))?;

    let abs = Path::new(project_path).join(path);
    let content = fs::metadata(&abs)
        .ok()
        .filter(|m| m.len() <= MAX_SOURCE_BYTES)
        .and_then(|_| fs::read(&abs).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok());

    let mut lines: BTreeSet<u32> = file.line_hits.keys().copied().collect();
    lines.extend(file.branch_lines.keys().copied());
    let line_data = lines
        .into_iter()
        .map(|line| {
            let (bc, bt) = file.branch_lines.get(&line).copied().unwrap_or((0, 0));
            LineCoverage {
                line,
                hits: file.line_hits.get(&line).copied().unwrap_or(0),
                branches_covered: bc,
                branches_total: bt,
            }
        })
        .collect();

    Ok(FileCoverageDetail {
        path: file.path.clone(),
        lines: file.lines,
        branches: file.branches,
        functions: file.functions,
        line_data,
        uncovered_functions: file
            .function_list
            .iter()
            .filter(|f| f.2 == 0)
            .map(|f| (f.0, f.1.clone()))
            .collect(),
        stale: report.generated_at > 0 && modified_ms(&abs) > report.generated_at + 2000,
        content,
    })
}

#[tauri::command]
pub async fn get_file_coverage(project_path: String, path: String) -> Result<FileCoverageDetail, String> {
    file_detail(&project_path, &path)
}

// ---------------------------------------------------------------------------
// Cobertura das linhas alteradas (diff coverage)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffFileCoverage {
    pub path: String,
    /// Linhas adicionadas/alteradas no arquivo.
    pub changed: u64,
    /// Dessas, quantas são executáveis (aparecem no relatório).
    pub instrumented: u64,
    pub covered: u64,
    pub uncovered_lines: Vec<u32>,
    /// Linhas alteradas com branch parcialmente coberta.
    pub partial_lines: Vec<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffCoverage {
    pub base: String,
    pub merge_base: String,
    pub changed_files: u64,
    pub instrumented: u64,
    pub covered: u64,
    pub files: Vec<DiffFileCoverage>,
    /// Arquivos de código alterados que não aparecem no relatório (nenhum teste os carregou).
    pub files_without_data: Vec<String>,
}

/// Linhas novas por arquivo a partir de um `git diff --unified=0`.
pub fn parse_diff_added_lines(diff: &str) -> BTreeMap<String, Vec<u32>> {
    static HUNK: OnceLock<Regex> = OnceLock::new();
    let hunk = HUNK.get_or_init(|| Regex::new(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@").unwrap());
    let mut out: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut current: Option<String> = None;
    for line in diff.lines() {
        if let Some(path) = line.strip_prefix("+++ ") {
            current = if path == "/dev/null" {
                None
            } else {
                Some(unquote_git_path(path).trim_start_matches("b/").to_string())
            };
            continue;
        }
        if let (Some(path), Some(c)) = (current.as_ref(), hunk.captures(line)) {
            let start: u32 = c[1].parse().unwrap_or(0);
            let count: u32 = c.get(2).map(|m| m.as_str().parse().unwrap_or(0)).unwrap_or(1);
            let entry = out.entry(path.clone()).or_default();
            entry.extend(start..start + count);
        }
    }
    out.retain(|_, lines| !lines.is_empty());
    out
}

/// Caminhos com espaços/acentos vêm entre aspas e com escapes octais no git.
fn unquote_git_path(path: &str) -> String {
    let path = path.trim();
    if !(path.starts_with('"') && path.ends_with('"')) {
        return path.to_string();
    }
    let inner = &path[1..path.len() - 1];
    let mut bytes = Vec::new();
    let mut chars = inner.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' {
            let mut buf = [0u8; 4];
            bytes.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
            continue;
        }
        match chars.next() {
            Some(d @ '0'..='7') => {
                let mut oct = d.to_string();
                for _ in 0..2 {
                    if let Some(n) = chars.peek().copied().filter(|n| n.is_digit(8)) {
                        oct.push(n);
                        chars.next();
                    }
                }
                bytes.push(u8::from_str_radix(&oct, 8).unwrap_or(b'?'));
            }
            Some('t') => bytes.push(b'\t'),
            Some('n') => bytes.push(b'\n'),
            Some(other) => {
                let mut buf = [0u8; 4];
                bytes.extend_from_slice(other.encode_utf8(&mut buf).as_bytes());
            }
            None => {}
        }
    }
    String::from_utf8_lossy(&bytes).to_string()
}

fn git_out(project_path: &str, args: &[&str]) -> Option<String> {
    let output = git_command(project_path).args(args).output().ok()?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).to_string())
}

fn ref_exists(project_path: &str, name: &str) -> bool {
    git_out(project_path, &["rev-parse", "--verify", "--quiet", &format!("{name}^{{commit}}")]).is_some()
}

/// Branch base sugerida: a padrão do remoto (origin/HEAD) ou main/master/develop.
pub fn default_base(project_path: &str) -> Option<String> {
    if let Some(head) = git_out(project_path, &["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]) {
        let head = head.trim().to_string();
        if !head.is_empty() {
            return Some(head);
        }
    }
    ["origin/main", "origin/master", "origin/MASTER", "origin/develop", "main", "master", "develop"]
        .into_iter()
        .find(|b| ref_exists(project_path, b))
        .map(String::from)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageBases {
    pub default: Option<String>,
    pub current: Option<String>,
    pub branches: Vec<String>,
}

#[tauri::command]
pub async fn get_coverage_bases(project_path: String) -> Result<CoverageBases, String> {
    let refs = git_out(&project_path, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"])
        .unwrap_or_default();
    let mut branches: Vec<String> = refs
        .lines()
        .map(str::trim)
        .filter(|b| !b.is_empty() && !b.ends_with("/HEAD") && *b != "origin")
        .map(String::from)
        .collect();
    branches.sort();
    branches.dedup();
    Ok(CoverageBases {
        default: default_base(&project_path),
        current: git_out(&project_path, &["rev-parse", "--abbrev-ref", "HEAD"]).map(|s| s.trim().to_string()),
        branches,
    })
}

const CODE_EXTENSIONS: &[&str] = &[
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte", "cs", "vb", "fs", "go", "rs", "java", "kt", "scala",
    "rb", "py",
];

fn is_test_path(path: &str) -> bool {
    let p = path.to_lowercase();
    let name = p.rsplit('/').next().unwrap_or(&p);
    p.contains("/test/") || p.contains("/tests/") || p.starts_with("test/") || p.starts_with("tests/")
        || p.contains("/spec/") || p.starts_with("spec/") || p.contains("__tests__")
        || p.contains(".test.") || p.contains(".spec.") || name.ends_with("_test.go") || name.ends_with("_test.py")
        || name.starts_with("test_") || name.ends_with("_spec.rb") || name.ends_with("_test.rb")
        || p.contains(".test/") || p.contains(".tests/") || name.ends_with("tests.cs") || name.ends_with("test.cs")
        || name.ends_with("test.java") || name.ends_with("tests.java")
}

pub fn compute_diff_coverage(report: &CoverageReport, changed: &BTreeMap<String, Vec<u32>>) -> (Vec<DiffFileCoverage>, Vec<String>) {
    let by_path: HashMap<String, &FileCoverage> = report.files.iter().map(|f| (f.path.to_lowercase(), f)).collect();
    // Extensões que o relatório cobre: um relatório de .NET não acusa .ts sem cobertura.
    let report_exts: BTreeSet<String> = report
        .files
        .iter()
        .filter_map(|f| f.path.rsplit('.').next().map(|e| e.to_lowercase()))
        .collect();

    let mut files = Vec::new();
    let mut without = Vec::new();
    for (path, lines) in changed {
        match by_path.get(&path.to_lowercase()) {
            Some(file) => {
                let mut d = DiffFileCoverage {
                    path: path.clone(),
                    changed: lines.len() as u64,
                    instrumented: 0,
                    covered: 0,
                    uncovered_lines: Vec::new(),
                    partial_lines: Vec::new(),
                };
                for line in lines {
                    if let Some(hits) = file.line_hits.get(line) {
                        d.instrumented += 1;
                        if *hits > 0 {
                            d.covered += 1;
                            if let Some((c, t)) = file.branch_lines.get(line) {
                                if c < t {
                                    d.partial_lines.push(*line);
                                }
                            }
                        } else {
                            d.uncovered_lines.push(*line);
                        }
                    }
                }
                if d.instrumented > 0 {
                    files.push(d);
                }
            }
            None => {
                let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
                if CODE_EXTENSIONS.contains(&ext.as_str()) && report_exts.contains(&ext) && !is_test_path(path) {
                    without.push(path.clone());
                }
            }
        }
    }
    // Pior primeiro.
    files.sort_by(|a, b| b.uncovered_lines.len().cmp(&a.uncovered_lines.len()).then(a.path.cmp(&b.path)));
    (files, without)
}

pub fn diff_coverage(project_path: &str, base: Option<&str>) -> Result<DiffCoverage, String> {
    let report = cached(project_path)?;
    let base = base
        .filter(|b| !b.is_empty())
        .map(String::from)
        .or_else(|| default_base(project_path))
        .ok_or("Não foi possível descobrir a branch base. Escolha uma na lista.")?;
    let merge_base = git_out(project_path, &["merge-base", "HEAD", &base])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| base.clone());

    // Diferença entre a base e a pasta de trabalho (inclui o que ainda não foi commitado).
    let diff = git_out(
        project_path,
        &["-c", "core.quotepath=off", "diff", "--unified=0", "--no-color", "--no-ext-diff", "-M", &merge_base, "--"],
    )
    .ok_or_else(|| format!("git diff contra {base} falhou"))?;
    let mut changed = parse_diff_added_lines(&diff);

    // Arquivos novos ainda não adicionados ao git: todas as linhas contam.
    if let Some(untracked) = git_out(project_path, &["-c", "core.quotepath=off", "ls-files", "--others", "--exclude-standard"]) {
        for path in untracked.lines().map(str::trim).filter(|p| !p.is_empty()) {
            let abs = Path::new(project_path).join(path);
            if fs::metadata(&abs).map(|m| m.len() > MAX_SOURCE_BYTES).unwrap_or(true) {
                continue;
            }
            if let Ok(text) = fs::read_to_string(&abs) {
                let count = text.lines().count() as u32;
                if count > 0 {
                    changed.insert(path.to_string(), (1..=count).collect());
                }
            }
        }
    }

    let (files, files_without_data) = compute_diff_coverage(&report, &changed);
    Ok(DiffCoverage {
        base,
        merge_base: merge_base.chars().take(10).collect(),
        changed_files: changed.len() as u64,
        instrumented: files.iter().map(|f| f.instrumented).sum(),
        covered: files.iter().map(|f| f.covered).sum(),
        files,
        files_without_data,
    })
}

#[tauri::command]
pub async fn get_diff_coverage(project_path: String, base: Option<String>) -> Result<DiffCoverage, String> {
    tauri::async_runtime::spawn_blocking(move || diff_coverage(&project_path, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Apoio aos runners
// ---------------------------------------------------------------------------

/// Script carregado com `-r` (RUBYOPT) que mede a cobertura com o módulo `Coverage`
/// do próprio Ruby e grava `ruby-coverage.json` ao sair (depois dos testes).
pub fn write_ruby_coverage_script(dir: &Path, project_path: &str) -> std::io::Result<PathBuf> {
    let script = dir.join("devbrook_coverage.rb");
    let output = cli_path(&dir.join("ruby-coverage.json"));
    let root = slash(project_path).trim_end_matches('/').to_string();
    let content = format!(
        r#"# Gerado pelo Dev Brook: mede cobertura com o módulo Coverage do Ruby.
require 'coverage'
require 'json'
Coverage.start(lines: true, branches: true, methods: true)
__devbrook_root = {root:?}.downcase
at_exit do
  begin
    result = Coverage.result
    files = {{}}
    result.each do |path, data|
      norm = path.tr('\\', '/')
      next unless norm.downcase.start_with?(__devbrook_root + '/')
      next if norm =~ %r{{/(vendor|spec|test|\.bundle)/}}
      branches = []
      (data[:branches] || {{}}).each do |cond, arms|
        arms.each {{ |_arm, hits| branches << [cond[2], hits] }}
      end
      methods = (data[:methods] || {{}}).map {{ |key, hits| [key[2], key[1].to_s, hits] }}
      files[norm] = {{ 'lines' => data[:lines], 'branches' => branches, 'methods' => methods }}
    end
    File.write({output:?}, JSON.generate({{ 'files' => files }}))
  rescue Exception => e
    warn "[devbrook] coverage: #{{e.message}}"
  end
end
"#
    );
    fs::write(&script, content)?;
    Ok(script)
}

/// Init script do Gradle: aplica o JaCoCo em todo projeto Java e gera o XML depois dos testes.
pub fn write_gradle_init_script(dir: &Path) -> std::io::Result<PathBuf> {
    let script = dir.join("devbrook-jacoco.gradle");
    let out = cli_path(dir);
    let content = format!(
        r#"// Gerado pelo Dev Brook: cobertura com JaCoCo sem alterar o build.gradle.
allprojects {{
    plugins.withId('java') {{
        apply plugin: 'jacoco'
        def reportTask = tasks.findByName('jacocoTestReport')
        tasks.withType(Test).configureEach {{ finalizedBy 'jacocoTestReport' }}
        tasks.matching {{ it.name == 'jacocoTestReport' }}.configureEach {{
            reports {{
                xml.required = true
                xml.outputLocation = file("{out}/${{project.path.replace(':', '_')}}-jacoco.xml")
            }}
        }}
    }}
}}
"#
    );
    fs::write(&script, content)?;
    Ok(script)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "devbrook-cov-{name}-{}",
            std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn parses_lcov() {
        let root = Path::new("/repo");
        let lcov = "TN:\nSF:/repo/src/math.ts\nFN:1,add\nFN:5,sub\nFNDA:3,add\nFNDA:0,sub\nFNF:2\nFNH:1\nDA:1,3\nDA:2,3\nDA:5,0\nDA:6,0\nBRDA:2,0,0,3\nBRDA:2,0,1,0\nBRDA:6,1,0,-\nBRF:3\nBRH:1\nLF:4\nLH:2\nend_of_record\nSF:src/util.ts\nDA:1,1\nend_of_record\n";
        let files = parse_lcov(lcov, root, &[root]);
        assert_eq!(files.len(), 2);
        let math = &files[0];
        assert_eq!(math.path, "src/math.ts");
        assert_eq!(math.lines, Counter { found: 4, hit: 2 });
        assert_eq!(math.branches, Counter { found: 3, hit: 1 });
        assert_eq!(math.functions, Counter { found: 2, hit: 1 });
        assert_eq!(math.branch_lines.get(&2), Some(&(1, 2)));
        assert_eq!(files[1].path, "src/util.ts");
    }

    #[test]
    fn parses_coverlet_cobertura() {
        let dir = temp("cob");
        fs::create_dir_all(dir.join("src/Api")).unwrap();
        fs::write(dir.join("src/Api/Calc.cs"), "class Calc {}").unwrap();
        let src = slash(&dir.join("src").to_string_lossy());
        let xml = format!(r#"<?xml version="1.0" encoding="utf-8"?>
<coverage line-rate="0.5" branch-rate="0.5" version="1.9" timestamp="1700000000" lines-covered="2" lines-valid="4">
  <sources><source>{src}/</source></sources>
  <packages><package name="Api" line-rate="0.5">
    <classes>
      <class name="Api.Calc" filename="Api/Calc.cs" line-rate="0.5">
        <methods>
          <method name="Add" signature="(int,int)" line-rate="1"><lines><line number="10" hits="2" branch="false" /></lines></method>
          <method name="Div" signature="(int,int)" line-rate="0"><lines><line number="20" hits="0" branch="false" /></lines></method>
        </methods>
        <lines>
          <line number="10" hits="2" branch="false" />
          <line number="11" hits="2" branch="true" condition-coverage="50% (1/2)"><conditions><condition number="0" type="jump" coverage="50%" /></conditions></line>
          <line number="20" hits="0" branch="false" />
          <line number="21" hits="0" branch="false" />
        </lines>
      </class>
      <class name="Api.Calc/&lt;&gt;c" filename="Api/Calc.cs" line-rate="1">
        <methods />
        <lines><line number="30" hits="1" branch="false" /></lines>
      </class>
    </classes>
  </package></packages>
</coverage>"#);
        let files = parse_cobertura(&xml, &dir, &dir.join("TestResults/abc"));
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "src/Api/Calc.cs");
        assert_eq!(f.lines, Counter { found: 5, hit: 3 });
        assert_eq!(f.branches, Counter { found: 2, hit: 1 });
        assert_eq!(f.functions, Counter { found: 2, hit: 1 });
        assert_eq!(f.function_list[1], (20, "Div".to_string(), 0));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn parses_go_profile_with_duplicates() {
        let root = Path::new("/repo");
        let modules = vec![("example.com/app".to_string(), "".to_string()), ("example.com/app/tools".to_string(), "tools".to_string())];
        let profile = "mode: count\nexample.com/app/calc/calc.go:3.24,5.2 1 4\nexample.com/app/calc/calc.go:7.24,9.16 2 0\nexample.com/app/calc/calc.go:3.24,5.2 1 0\nexample.com/app/tools/x.go:1.1,2.2 1 1\n";
        let files = parse_go_profile(profile, root, &modules);
        assert_eq!(files.len(), 2);
        let calc = files.iter().find(|f| f.path == "calc/calc.go").unwrap();
        assert_eq!(calc.lines, Counter { found: 3, hit: 1 }, "statements, bloco repetido conta uma vez");
        assert_eq!(calc.line_hits.get(&4), Some(&4));
        assert_eq!(calc.line_hits.get(&8), Some(&0));
        assert!(files.iter().any(|f| f.path == "tools/x.go"));
    }

    #[test]
    fn parses_jacoco() {
        let dir = temp("jacoco");
        fs::create_dir_all(dir.join("src/main/java/com/acme")).unwrap();
        fs::write(dir.join("src/main/java/com/acme/Calc.java"), "class Calc {}").unwrap();
        let xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="app"><sessioninfo id="x" start="1" dump="2"/><package name="com/acme"><class name="com/acme/Calc" sourcefilename="Calc.java"><method name="&lt;init&gt;" desc="()V" line="3"><counter type="METHOD" missed="0" covered="1"/></method><method name="add" desc="(II)I" line="5"><counter type="INSTRUCTION" missed="0" covered="4"/><counter type="METHOD" missed="0" covered="1"/></method><method name="div" desc="(II)I" line="9"><counter type="METHOD" missed="1" covered="0"/></method></class><sourcefile name="Calc.java"><line nr="3" mi="0" ci="3" mb="0" cb="0"/><line nr="5" mi="0" ci="4" mb="1" cb="1"/><line nr="9" mi="5" ci="0" mb="2" cb="0"/><counter type="LINE" missed="1" covered="2"/></sourcefile></package></report>"#;
        let index = SourceIndex::build(&dir);
        let files = parse_jacoco(xml, &dir, &index);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "src/main/java/com/acme/Calc.java");
        assert_eq!(f.lines, Counter { found: 3, hit: 2 });
        assert_eq!(f.branches, Counter { found: 4, hit: 1 });
        assert_eq!(f.functions, Counter { found: 3, hit: 2 });
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn parses_ruby_formats() {
        let root = Path::new("/repo");
        let ours: Value = serde_json::from_str(r#"{"files": {"/repo/lib/calc.rb": {"lines": [null, 1, 1, 0, null], "branches": [[3, 1], [3, 0]], "methods": [[2, "add", 1], [4, "div", 0]]}}}"#).unwrap();
        let f = &parse_ruby_json(&ours, root)[0];
        assert_eq!(f.path, "lib/calc.rb");
        assert_eq!(f.lines, Counter { found: 3, hit: 2 });
        assert_eq!(f.branches, Counter { found: 2, hit: 1 });
        assert_eq!(f.functions, Counter { found: 2, hit: 1 });

        let simplecov: Value = serde_json::from_str(r#"{"RSpec": {"coverage": {"/repo/lib/calc.rb": {"lines": [null, 1, 0], "branches": {"[:if, 0, 2, 4, 2, 10]": {"[:then, 1, 2, 4, 2, 6]": 1, "[:else, 2, 2, 4, 2, 10]": 0}}}}, "timestamp": 1}, "Minitest": {"coverage": {"/repo/lib/calc.rb": {"lines": [null, 0, 1]}}, "timestamp": 1}}"#).unwrap();
        let f = &parse_ruby_json(&simplecov, root)[0];
        assert_eq!(f.lines, Counter { found: 2, hit: 2 }, "execuções juntadas pelo maior valor");
        assert_eq!(f.branch_lines.get(&2), Some(&(1, 2)));
    }

    #[test]
    fn parses_diff_hunks() {
        let diff = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,0 +2,3 @@\n+x\n+y\n+z\n@@ -10 +13 @@\n-a\n+b\n@@ -20,2 +23,0 @@\n-c\n-d\ndiff --git a/old.ts b/old.ts\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n+++ \"b/src/\\303\\247a\\303\\247.ts\"\n@@ -0,0 +1 @@\n+y\n";
        let lines = parse_diff_added_lines(diff);
        assert_eq!(lines.get("src/a.ts"), Some(&vec![2, 3, 4, 13]));
        assert!(!lines.contains_key("old.ts"));
        assert_eq!(lines.get("src/çaç.ts"), Some(&vec![1]));
    }

    #[test]
    fn computes_diff_coverage() {
        let mut file = FileCoverage::new("src/a.ts".into());
        file.line_hits = [(2, 1), (3, 0), (4, 5), (20, 0)].into_iter().collect();
        file.branch_lines = [(4, (1, 2))].into_iter().collect();
        let report = CoverageReport {
            format: "lcov".into(), sources: vec![], generated_at: 0, totals: CoverageTotals::default(),
            files: vec![file],
        };
        let mut changed = BTreeMap::new();
        changed.insert("src/a.ts".to_string(), vec![1, 2, 3, 4]);
        changed.insert("src/new.ts".to_string(), vec![1, 2]);
        changed.insert("src/new.spec.ts".to_string(), vec![1]);
        changed.insert("README.md".to_string(), vec![1]);
        changed.insert("Api/Calc.cs".to_string(), vec![1]);
        let (files, without) = compute_diff_coverage(&report, &changed);
        assert_eq!(files.len(), 1);
        assert_eq!((files[0].changed, files[0].instrumented, files[0].covered), (4, 3, 2));
        assert_eq!(files[0].uncovered_lines, vec![3]);
        assert_eq!(files[0].partial_lines, vec![4]);
        assert_eq!(without, vec!["src/new.ts".to_string()], "teste, .md e .cs (fora do relatório) não contam");
    }

    #[test]
    fn repo_relative_paths() {
        let root = Path::new("C:/Users/dev/repo");
        assert_eq!(to_repo_relative(root, None, "c:\\users\\DEV\\repo\\src\\a.cs"), "src\\a.cs".replace('\\', "/"));
        assert_eq!(to_repo_relative(root, Some(Path::new("C:/Users/dev/repo/web")), "./src/../lib/x.ts"), "web/lib/x.ts");
        assert_eq!(normalize_dots("a/./b/../c"), "a/c");
    }

    #[test]
    fn finds_and_loads_reports() {
        let dir = temp("find");
        let p = dir.to_string_lossy().to_string();
        fs::create_dir_all(dir.join("coverage")).unwrap();
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules/x/coverage")).unwrap();
        fs::write(dir.join("src/a.ts"), "a\nb\n").unwrap();
        fs::write(dir.join("coverage/lcov.info"), "SF:src/a.ts\nDA:1,1\nDA:2,0\nend_of_record\nSF:/somewhere/else/dep.ts\nDA:1,1\nend_of_record\n").unwrap();
        fs::write(dir.join("node_modules/x/coverage/lcov.info"), "SF:x\nDA:1,1\nend_of_record\n").unwrap();
        let candidates = find_reports(&p);
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].path, "coverage/lcov.info");

        let result = load(&p, None);
        assert_eq!(result.status, "ok");
        let report = result.report.unwrap();
        assert_eq!(report.files.len(), 1, "arquivo fora do repositório é descartado");
        assert_eq!(report.totals.lines, Counter { found: 2, hit: 1 });

        let detail = file_detail(&p, "src/a.ts").unwrap();
        assert_eq!(detail.line_data.len(), 2);
        assert_eq!(detail.content.as_deref(), Some("a\nb\n"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn detects_formats() {
        let dir = temp("fmt");
        fs::write(dir.join("coverage.xml"), "<?xml version=\"1.0\" ?><coverage version=\"7.4\" line-rate=\"1\">").unwrap();
        fs::write(dir.join("jacoco.xml"), "<?xml?><!DOCTYPE report PUBLIC \"-//JACOCO//DTD Report 1.1//EN\" \"report.dtd\"><report name=\"x\"><sessioninfo/>").unwrap();
        fs::write(dir.join("coverage.out"), "mode: set\n").unwrap();
        fs::write(dir.join("other.out"), "hello\n").unwrap();
        assert_eq!(detect_format(&dir.join("coverage.xml")), Some("cobertura"));
        assert_eq!(detect_format(&dir.join("jacoco.xml")), Some("jacoco"));
        assert_eq!(detect_format(&dir.join("coverage.out")), Some("go"));
        assert_eq!(detect_format(&dir.join("other.out")), None);
        fs::remove_dir_all(dir).ok();
    }
}
