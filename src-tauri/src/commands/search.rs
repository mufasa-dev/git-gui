//! Pesquisa no conteúdo dos arquivos (como o "Pesquisar" do VS Code), usando `git grep`.
//!
//! - Na cópia local (worktree) procura nos arquivos versionados e nos novos, respeitando
//!   o `.gitignore`.
//! - Em outra branch procura direto no conteúdo commitado dela, sem checkout.

use crate::utils::git_command_async;
use serde::{Deserialize, Serialize};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

/// Cada pesquisa nova invalida a anterior: o processo antigo é encerrado assim que percebe.
static SEARCH_GENERATION: AtomicU64 = AtomicU64::new(0);

const DEFAULT_MAX_RESULTS: usize = 2000;
const MAX_RESULTS_LIMIT: usize = 20000;
/// Linhas muito longas (arquivos minificados) são recortadas em volta da ocorrência.
const MAX_PREVIEW_BYTES: usize = 400;
const PREVIEW_CONTEXT_BYTES: usize = 80;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub include: Option<String>,
    #[serde(default)]
    pub exclude: Option<String>,
    #[serde(default)]
    pub max_results: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    /// Linha (começa em 1).
    pub line: u32,
    /// Coluna da primeira ocorrência, em bytes (começa em 1).
    pub column: u32,
    pub text: String,
    /// O texto foi recortado no começo / no fim (linha longa demais).
    pub cut_start: bool,
    pub cut_end: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub matches: Vec<SearchMatch>,
    /// Parou no limite de resultados.
    pub truncated: bool,
    /// Uma pesquisa mais nova começou antes desta terminar.
    pub cancelled: bool,
}

/// Converte a lista "src/**, *.ts, dist" (estilo VS Code) em pathspecs do git.
fn to_pathspecs(input: &Option<String>, exclude: bool) -> Vec<String> {
    let magic = if exclude { ":(exclude,glob)" } else { ":(glob)" };
    let mut specs = Vec::new();

    for raw in input.as_deref().unwrap_or("").split(',') {
        let mut pattern = raw.trim().replace('\\', "/");
        if pattern.is_empty() {
            continue;
        }
        if let Some(rest) = pattern.strip_prefix("./") {
            pattern = rest.to_string();
        }
        let anchored = pattern.starts_with('/');
        let pattern = pattern.trim_matches('/').to_string();
        if pattern.is_empty() {
            continue;
        }

        // Sem "/" no começo, vale em qualquer pasta (como no VS Code).
        let base = if anchored || pattern.starts_with("**/") {
            pattern
        } else {
            format!("**/{pattern}")
        };

        // O próprio caminho (arquivo) e tudo dentro dele (pasta).
        specs.push(format!("{magic}{base}"));
        if !base.ends_with("/**") {
            specs.push(format!("{magic}{base}/**"));
        }
    }

    specs
}

/// Ajusta um índice em bytes para cair numa fronteira de caractere UTF-8.
fn floor_char_boundary(text: &str, mut index: usize) -> usize {
    index = index.min(text.len());
    while index > 0 && !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn build_preview(text: &str, column: usize) -> (String, bool, bool) {
    let text = text.trim_end_matches('\r');
    if text.len() <= MAX_PREVIEW_BYTES {
        return (text.to_string(), false, false);
    }

    let match_start = column.saturating_sub(1);
    let start = floor_char_boundary(text, match_start.saturating_sub(PREVIEW_CONTEXT_BYTES));
    let end = floor_char_boundary(text, start + MAX_PREVIEW_BYTES);
    (text[start..end].to_string(), start > 0, end < text.len())
}

enum RunOutcome {
    Done(SearchResult),
    /// O git não tem suporte a PCRE: tenta de novo com regex estendida (-E).
    NoPcre,
}

async fn run_grep(
    path: &str,
    branch: &str,
    worktree: bool,
    options: &SearchOptions,
    use_pcre: bool,
    generation: u64,
) -> Result<RunOutcome, String> {
    let max_results = options
        .max_results
        .unwrap_or(DEFAULT_MAX_RESULTS)
        .clamp(1, MAX_RESULTS_LIMIT);

    let mut cmd = git_command_async(path);
    cmd.args([
        "-c",
        "core.quotepath=false",
        "grep",
        "-z",
        "-n",
        "--column",
        "-I",
        "--no-color",
    ]);
    if !options.case_sensitive {
        cmd.arg("-i");
    }
    if options.whole_word {
        cmd.arg("-w");
    }
    if options.regex {
        cmd.arg(if use_pcre { "-P" } else { "-E" });
    } else {
        cmd.arg("-F");
    }
    if worktree {
        cmd.arg("--untracked");
    }
    cmd.arg("-e").arg(&options.query);
    if !worktree {
        cmd.arg(branch);
    }
    cmd.arg("--");
    cmd.args(to_pathspecs(&options.include, false));
    cmd.args(to_pathspecs(&options.exclude, true));

    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("Falha ao ler a saída do git grep")?;
    let mut stderr = child.stderr.take().ok_or("Falha ao ler os erros do git grep")?;
    let stderr_task = tokio::spawn(async move {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer).await;
        String::from_utf8_lossy(&buffer).to_string()
    });

    let rev_prefix = format!("{branch}:");
    let mut result = SearchResult::default();
    let mut reader = BufReader::new(stdout).split(b'\n');

    while let Some(raw) = reader.next_segment().await.map_err(|e| e.to_string())? {
        if SEARCH_GENERATION.load(Ordering::SeqCst) != generation {
            let _ = child.kill().await;
            result.cancelled = true;
            return Ok(RunOutcome::Done(result));
        }

        // Formato com -z: caminho \0 linha \0 coluna \0 texto
        let mut parts = raw.splitn(4, |byte| *byte == 0);
        let (Some(file), Some(line), Some(column), Some(text)) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };

        let file = String::from_utf8_lossy(file);
        let file = if worktree {
            file.to_string()
        } else {
            file.strip_prefix(&rev_prefix).unwrap_or(&file).to_string()
        };
        let line = String::from_utf8_lossy(line).parse::<u32>().unwrap_or(0);
        let column = String::from_utf8_lossy(column).parse::<u32>().unwrap_or(1);
        let text = String::from_utf8_lossy(text);
        let (text, cut_start, cut_end) = build_preview(&text, column as usize);

        result.matches.push(SearchMatch {
            path: file,
            line,
            column,
            text,
            cut_start,
            cut_end,
        });

        if result.matches.len() >= max_results {
            result.truncated = true;
            let _ = child.kill().await;
            return Ok(RunOutcome::Done(result));
        }
    }

    let status = child.wait().await.map_err(|e| e.to_string())?;
    let stderr = stderr_task.await.unwrap_or_default();

    // 0 = achou, 1 = nada encontrado. Qualquer outro código é erro (ex.: regex inválida).
    match status.code() {
        Some(0) | Some(1) => Ok(RunOutcome::Done(result)),
        _ => {
            let message = stderr.trim();
            let lower = message.to_lowercase();
            if use_pcre && (lower.contains("perl") || lower.contains("pcre")) && lower.contains("compiled") {
                return Ok(RunOutcome::NoPcre);
            }
            let message = message
                .lines()
                .map(|line| line.trim_start_matches("fatal: ").trim_start_matches("error: "))
                .collect::<Vec<_>>()
                .join(" ");
            Err(if message.is_empty() { "git grep falhou".to_string() } else { message })
        }
    }
}

#[tauri::command]
pub async fn search_in_files(
    path: String,
    branch: String,
    worktree: bool,
    options: SearchOptions,
) -> Result<SearchResult, String> {
    let generation = SEARCH_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;

    if options.query.is_empty() {
        return Ok(SearchResult::default());
    }
    if !worktree && branch.trim().is_empty() {
        return Err("Nenhuma branch selecionada".to_string());
    }

    // Regex no estilo PCRE (igual ao JavaScript); se o git não tiver suporte, usa -E.
    match run_grep(&path, &branch, worktree, &options, true, generation).await? {
        RunOutcome::Done(result) => Ok(result),
        RunOutcome::NoPcre => match run_grep(&path, &branch, worktree, &options, false, generation).await? {
            RunOutcome::Done(result) => Ok(result),
            RunOutcome::NoPcre => Err("git grep falhou".to_string()),
        },
    }
}

/// Cancela a pesquisa em andamento (ao limpar o campo, por exemplo).
#[tauri::command]
pub fn cancel_search() {
    SEARCH_GENERATION.fetch_add(1, Ordering::SeqCst);
}
