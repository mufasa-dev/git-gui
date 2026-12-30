//! Busca no histórico: commits que adicionaram ou removeram um texto (`git log -S`).
//!
//! Cada commit é enviado assim que é encontrado, porque o git precisa ler o conteúdo de
//! todos os commits e isso demora em repositórios grandes.

use crate::utils::git_command_async;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

/// Cada busca nova (ou um cancelamento) invalida a anterior.
static GENERATION: AtomicU64 = AtomicU64::new(0);

const MAX_COMMITS: usize = 1000;
const MAX_SAMPLES: usize = 3;
const MAX_SAMPLE_CHARS: usize = 160;
const CANCEL_CHECK: Duration = Duration::from_millis(100);
/// Marca o começo de cada commit na saída; não aparece no começo de linha de um diff.
const COMMIT_MARK: u8 = 0x01;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySearchOptions {
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub regex: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct HistorySample {
    pub added: bool,
    pub text: String,
}

#[derive(Serialize, Debug, Clone, Default)]
pub struct HistoryMatch {
    pub hash: String,
    /// Arquivos em que a quantidade de ocorrências mudou.
    pub files: Vec<String>,
    /// Ocorrências nas linhas adicionadas e nas removidas.
    pub added: usize,
    pub removed: usize,
    /// Primeiras linhas encontradas.
    pub samples: Vec<HistorySample>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct HistorySearchOutcome {
    /// Parou no limite de commits.
    pub truncated: bool,
    pub cancelled: bool,
}

/// O git usa expressões POSIX, sem `\d` nem `(?:...)`; traduz os atalhos mais comuns.
fn to_posix(pattern: &str) -> String {
    let mut result = String::new();
    let mut in_brackets = false;
    let mut chars = pattern.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match (chars.next(), in_brackets) {
                (Some('d'), true) => result.push_str("0-9"),
                (Some('d'), false) => result.push_str("[0-9]"),
                (Some('w'), true) => result.push_str("A-Za-z0-9_"),
                (Some('s'), true) => result.push_str(" \t"),
                (Some(other), _) => {
                    result.push('\\');
                    result.push(other);
                }
                (None, _) => result.push('\\'),
            },
            '[' if !in_brackets => {
                in_brackets = true;
                result.push('[');
            }
            ']' if in_brackets => {
                in_brackets = false;
                result.push(']');
            }
            '(' if !in_brackets && chars.peek() == Some(&'?') => {
                let rest: String = chars.clone().take(2).collect();
                if rest == "?:" {
                    chars.next();
                    chars.next();
                }
                result.push('(');
            }
            _ => result.push(c),
        }
    }
    result
}

/// Lê a saída de `git log -p -U0`, linha a linha.
struct Parser {
    matcher: Option<Regex>,
    current: Option<HistoryMatch>,
    file: String,
    /// Linhas que ainda faltam do trecho atual: dentro dele "--- x" é conteúdo, não cabeçalho.
    pending_removed: usize,
    pending_added: usize,
}

impl Parser {
    fn new(options: &HistorySearchOptions) -> Self {
        let source = if options.regex { options.query.clone() } else { regex::escape(&options.query) };
        Self {
            // Expressão que só o git entende: os commits aparecem, sem contagem.
            matcher: RegexBuilder::new(&source).case_insensitive(!options.case_sensitive).build().ok(),
            current: None,
            file: String::new(),
            pending_removed: 0,
            pending_added: 0,
        }
    }

    fn add_file(&mut self) {
        let Some(current) = &mut self.current else { return };
        if !self.file.is_empty() && !current.files.contains(&self.file) {
            current.files.push(self.file.clone());
        }
    }

    fn content(&mut self, added: bool, text: &str) {
        let (Some(matcher), Some(current)) = (&self.matcher, &mut self.current) else { return };
        let count = matcher.find_iter(text).count();
        if count == 0 {
            return;
        }
        if added { current.added += count } else { current.removed += count }
        if current.samples.len() < MAX_SAMPLES {
            // Em linha longa, mostra o trecho em volta da ocorrência.
            let start = matcher.find(text).map(|found| found.start()).unwrap_or(0);
            let skip = text[..start].chars().count().saturating_sub(40);
            let sample: String = if text.chars().count() > MAX_SAMPLE_CHARS {
                text.chars().skip(skip).take(MAX_SAMPLE_CHARS).collect()
            } else {
                text.to_string()
            };
            current.samples.push(HistorySample { added, text: sample.trim().to_string() });
        }
    }

    /// Devolve o commit anterior quando um novo começa.
    fn line(&mut self, raw: &[u8]) -> Option<HistoryMatch> {
        let line = String::from_utf8_lossy(raw);
        let line = line.trim_end_matches(['\n', '\r']);
        if self.pending_removed > 0 && line.starts_with('-') {
            self.pending_removed -= 1;
            self.content(false, &line[1..]);
            return None;
        }
        if self.pending_added > 0 && line.starts_with('+') {
            self.pending_added -= 1;
            self.content(true, &line[1..]);
            return None;
        }
        if raw.first() == Some(&COMMIT_MARK) {
            let previous = self.current.take();
            self.current = Some(HistoryMatch { hash: line[1..].to_string(), ..Default::default() });
            self.file.clear();
            (self.pending_removed, self.pending_added) = (0, 0);
            return previous;
        }
        if let Some(names) = line.strip_prefix("diff --git ") {
            (self.pending_removed, self.pending_added) = (0, 0);
            // Vale para binários, que não têm as linhas "---" e "+++".
            self.file = names.rsplit_once(" b/").map(|(_, name)| name.trim_end_matches('"').to_string()).unwrap_or_default();
            self.add_file();
        } else if let Some(header) = line.strip_prefix("@@ ") {
            let mut ranges = header.split(' ');
            let count = |range: Option<&str>| {
                range
                    .map(|range| range.split_once(',').map_or(Some(1), |(_, count)| count.parse().ok()))
                    .unwrap_or(None)
                    .unwrap_or(0)
            };
            self.pending_removed = count(ranges.next());
            self.pending_added = count(ranges.next());
        }
        None
    }
}

async fn run(
    repo_path: &str,
    branch: &str,
    options: HistorySearchOptions,
    generation: u64,
    mut on_match: impl FnMut(HistoryMatch),
) -> Result<HistorySearchOutcome, String> {
    let cancelled = || GENERATION.load(Ordering::SeqCst) != generation;
    if options.query.trim().is_empty() || branch.trim().is_empty() || branch.starts_with('-') {
        return Err("Informe o texto e a branch da busca.".to_string());
    }

    let mut command = git_command_async(repo_path);
    command.args([
        "-c", "core.quotepath=false",
        // Configurações do usuário que mudariam o formato lido aqui.
        "-c", "diff.noprefix=false",
        "-c", "diff.mnemonicPrefix=false",
        "-c", "log.showRoot=true",
        "-c", "log.showSignature=false",
        "log", "-p", "-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--format=%x01%H",
    ]);
    if !options.case_sensitive {
        command.arg("-i");
    }
    if options.regex {
        command.arg("--pickaxe-regex").arg(format!("-S{}", to_posix(&options.query)));
    } else {
        command.arg(format!("-S{}", options.query));
    }
    let mut child = command
        .arg(branch)
        .arg("--")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(child.stdout.take().ok_or("Sem saída do git")?);
    let mut parser = Parser::new(&options);
    let mut buffer = Vec::new();
    let mut found = 0;
    loop {
        // O git pode ficar muito tempo sem escrever nada: confere o cancelamento em paralelo.
        // `buffer` guarda a leitura parcial, então interromper a espera não perde dados.
        let read = tokio::select! {
            read = reader.read_until(b'\n', &mut buffer) => read.map_err(|e| e.to_string())?,
            _ = tokio::time::sleep(CANCEL_CHECK) => {
                if cancelled() {
                    return Ok(HistorySearchOutcome { truncated: false, cancelled: true });
                }
                continue;
            }
        };
        if read == 0 && buffer.is_empty() {
            break;
        }
        if cancelled() {
            return Ok(HistorySearchOutcome { truncated: false, cancelled: true });
        }
        if let Some(commit) = parser.line(&buffer) {
            on_match(commit);
            found += 1;
            if found >= MAX_COMMITS {
                return Ok(HistorySearchOutcome { truncated: true, cancelled: false });
            }
        }
        buffer.clear();
    }

    let mut errors = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let _ = stderr.read_to_string(&mut errors).await;
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(errors.trim().to_string());
    }
    if let Some(commit) = parser.current.take() {
        on_match(commit);
    }
    Ok(HistorySearchOutcome { truncated: false, cancelled: false })
}

#[tauri::command]
pub async fn search_history(
    repo_path: String,
    branch: String,
    options: HistorySearchOptions,
    on_match: Channel<HistoryMatch>,
) -> Result<HistorySearchOutcome, String> {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    run(&repo_path, &branch, options, generation, |commit| {
        let _ = on_match.send(commit);
    })
    .await
}

#[tauri::command]
pub fn cancel_history_search() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::super::operation::tests::TestRepo;
    use super::*;
    use std::sync::Mutex;

    /// A geração é global: um teste por vez, para um não cancelar o outro.
    static LOCK: Mutex<()> = Mutex::new(());

    fn search(repo: &TestRepo, query: &str, case_sensitive: bool, regex: bool) -> Result<Vec<HistoryMatch>, String> {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        let mut found = Vec::new();
        let options = HistorySearchOptions { query: query.into(), case_sensitive, regex };
        tauri::async_runtime::block_on(run(repo.path(), "main", options, generation, |commit| found.push(commit)))?;
        Ok(found)
    }

    #[test]
    fn finds_commits_that_added_and_removed_text() {
        let repo = TestRepo::new();
        let added = repo.commit("api ç.ts", "a\nfetchUser(1);\nfetchUser(2);\n", "adiciona");
        repo.commit("api ç.ts", "z\nfetchUser(1);\nfetchUser(2);\n", "outra linha");
        let removed = repo.commit("api ç.ts", "z\nfetchUser(2);\n", "remove uma");
        repo.git(&["mv", "api ç.ts", "novo.ts"]);
        repo.git(&["commit", "-q", "-m", "só renomeia"]);

        let found = search(&repo, "fetchuser", false, false).unwrap();
        assert_eq!(found.iter().map(|c| c.hash.clone()).collect::<Vec<_>>(), [removed, added]);
        assert_eq!((found[0].added, found[0].removed), (0, 1));
        assert_eq!((found[1].added, found[1].removed), (2, 0));
        assert_eq!(found[1].files, ["api ç.ts"]);
        assert_eq!(found[1].samples[0], HistorySample { added: true, text: "fetchUser(1);".into() });
        assert!(search(&repo, "fetchuser", true, false).unwrap().is_empty());
    }

    #[test]
    fn content_that_looks_like_diff_headers_is_counted() {
        let repo = TestRepo::new();
        repo.commit("a.sql", "-- alvo\n++ alvo\n@@ -1 +1 @@ alvo\n", "sql");
        repo.commit("a.sql", "x\n", "remove");
        let found = search(&repo, "alvo", true, false).unwrap();
        assert_eq!(found.iter().map(|c| (c.added, c.removed)).collect::<Vec<_>>(), [(0, 3), (3, 0)]);
        assert_eq!(found[0].files, ["a.sql"]);
    }

    #[test]
    fn supports_regex_and_literal_symbols() {
        let repo = TestRepo::new();
        repo.commit("a.ts", "v1.20 (beta)\n", "versão");
        assert_eq!(search(&repo, r"v\d+\.\d{2}", true, true).unwrap().len(), 1);
        assert_eq!(search(&repo, r"(?:v|w)[\d]\.", true, true).unwrap()[0].added, 1);
        assert_eq!(search(&repo, "(beta)", true, false).unwrap().len(), 1);
        assert!(search(&repo, "v.\\.99", true, true).unwrap().is_empty());
        assert!(search(&repo, "(beta", true, true).is_err());
        assert!(search(&repo, "  ", true, false).is_err());
    }

    #[test]
    fn options_in_query_are_not_flags() {
        let repo = TestRepo::new();
        repo.commit("a.txt", "--all\n", "flag");
        assert_eq!(search(&repo, "--all", true, false).unwrap().len(), 1);
    }

    #[test]
    fn stops_when_cancelled() {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let repo = TestRepo::new();
        repo.commit("a.txt", "alvo\n", "x");
        let old = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        cancel_history_search();
        let options = HistorySearchOptions { query: "alvo".into(), case_sensitive: true, regex: false };
        let mut found = 0;
        let outcome = tauri::async_runtime::block_on(run(repo.path(), "main", options, old, |_| found += 1)).unwrap();
        assert_eq!((outcome, found), (HistorySearchOutcome { truncated: false, cancelled: true }, 0));
    }
}
