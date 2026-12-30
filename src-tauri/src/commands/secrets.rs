//! Procura segredos, arquivos sensíveis e arquivos muito grandes no que está prestes a
//! entrar no commit. Só olha as linhas novas: o que já está no histórico não é avisado.
//!
//! O valor encontrado nunca sai daqui inteiro; a tela recebe só o começo dele.

use super::operation::blocking;
use git2::{Delta, DiffFindOptions, DiffOptions, ObjectType, Oid, Repository, RepositoryState};
use regex::{Regex, RegexSet};
use serde::Serialize;
use std::cell::RefCell;
use std::collections::HashSet;
use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

const MAX_FINDINGS: usize = 100;
/// Linhas enormes são arquivos gerados; o começo basta para não travar.
const MAX_LINE: usize = 20_000;
/// Acima disso o conteúdo não é lido, mas o tamanho já gera aviso.
const MAX_SCANNED_FILE: i64 = 10 * 1024 * 1024;
const LARGE_FILE: u64 = 10 * 1024 * 1024;
const IGNORED_FILE: &str = "devbrook-ignored-secrets";

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SecretFinding {
    /// Identifica o achado para "não avisar mais" (não permite recuperar o valor).
    pub id: String,
    /// "secret", "file" (arquivo sensível) ou "large".
    pub kind: String,
    /// Nome da regra; a tela traduz quando conhece.
    pub rule: String,
    pub file: String,
    pub line: Option<u32>,
    /// Começo do valor, com o resto escondido.
    pub preview: Option<String>,
    pub size: Option<u64>,
}

/// (regra, expressão). O grupo 1, quando existe, é o valor secreto.
const TOKEN_RULES: &[(&str, &str)] = &[
    ("private_key", r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----"),
    ("AWS", r"\b((?:AKIA|ASIA)[0-9A-Z]{16})\b"),
    ("GitHub", r"\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})"),
    ("GitLab", r"\b(glpat-[A-Za-z0-9_-]{20,})"),
    ("Azure DevOps", r"\b([A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4})\b"),
    ("Azure Storage", r"AccountKey=([A-Za-z0-9+/]{80,}={0,2})"),
    ("Slack", r"\b(xox[abeoprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com/services/T[A-Z0-9]+/B[A-Z0-9]+/[A-Za-z0-9]+)"),
    ("Google", r"\b(AIza[0-9A-Za-z_-]{35})"),
    ("Stripe", r"\b((?:sk|rk)_live_[0-9A-Za-z]{20,})"),
    ("Anthropic", r"\b(sk-ant-[A-Za-z0-9_-]{20,})"),
    ("OpenAI", r"\b(sk-(?:proj-|svcacct-)[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{40,})"),
    ("npm", r"\b(npm_[A-Za-z0-9]{36})\b"),
    ("SendGrid", r"\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})"),
    ("JWT", r"\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"),
];

const NAMES: &str = r"(?:password|passwd|passphrase|pwd|senha|secret|token|api[_-]?key|access[_-]?key|auth[_-]?key|private[_-]?key|credentials?)";

struct Rules {
    set: RegexSet,
    tokens: Vec<Regex>,
    /// usuario:senha@servidor
    url: Regex,
    /// Server=...;Password=...
    connection: Regex,
    /// senha = "valor"
    quoted: Regex,
    /// SENHA=valor (arquivos de configuração, sem aspas)
    plain: Regex,
}

fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| {
        let regex = |text: &str| Regex::new(text).expect("expressão válida");
        Rules {
            set: RegexSet::new(TOKEN_RULES.iter().map(|rule| rule.1)).expect("expressões válidas"),
            tokens: TOKEN_RULES.iter().map(|rule| regex(rule.1)).collect(),
            url: regex(r#"\b[a-zA-Z][a-zA-Z0-9+.-]*://[^\s:/@"']+:([^\s/@"']{4,})@([^\s/:"']+)"#),
            connection: regex(r#"(?i)\b(?:server|data source|host|endpoint)=[^;]+;.*\b(?:password|pwd)=([^;"'\s]{4,})"#),
            quoted: regex(&format!(r#"(?i)[\w.-]*{NAMES}[\w-]*["']?\s*(?::=|=>|[:=])\s*["'`]([^"'`\s]{{8,}})["'`]"#)),
            plain: regex(&format!(r#"(?i)^\s*(?:export\s+|-\s+)?[\w.-]*{NAMES}[\w-]*\s*[:=]\s*([^\s"'`#]{{8,}})\s*(?:#.*)?$"#)),
        }
    })
}

/// Textos que só ocupam o lugar do valor de verdade.
fn is_placeholder(value: &str) -> bool {
    let lower = value.to_lowercase();
    const WORDS: &[&str] = &[
        "example", "exemplo", "changeme", "change_me", "change-me", "placeholder", "dummy", "your", "xxxx", "****",
        "....", "todo", "redacted", "process.env", "import.meta", "os.environ", "getenv", "secrets.",
    ];
    WORDS.iter().any(|word| lower.contains(word))
        || value.contains("${") || value.contains("{{") || value.contains("$(") || value.contains("%(")
        || value.starts_with(['<', '$', '%', '@', '&', '*', '{', '['])
        || value.chars().all(|c| Some(c) == value.chars().next())
}

fn entropy(value: &str) -> f64 {
    let total = value.chars().count() as f64;
    let mut counts = std::collections::HashMap::new();
    for c in value.chars() {
        *counts.entry(c).or_insert(0u32) += 1;
    }
    counts.values().map(|&count| {
        let share = count as f64 / total;
        -share * share.log2()
    }).sum()
}

/// Atribuições genéricas dão alarme falso fácil: o valor precisa parecer aleatório.
fn looks_secret(value: &str) -> bool {
    !is_placeholder(value)
        && value.chars().any(|c| c.is_ascii_digit())
        && value.chars().any(|c| c.is_ascii_alphabetic())
        // Chamada de função, caminho ou acesso a propriedade, não um valor.
        && !value.contains(['(', ')', ' '])
        && !value.starts_with(['/', '.'])
        && entropy(value) >= 2.8
}

fn file_name(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).to_lowercase()
}

fn is_sensitive_file(path: &str) -> bool {
    let name = file_name(path);
    if name == ".env" || name.starts_with(".env.") {
        const SAFE: &[&str] = &["example", "exemplo", "sample", "template", "dist", "defaults", "schema"];
        return !name.split('.').any(|part| SAFE.contains(&part));
    }
    const NAMES: &[&str] = &[
        "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", ".netrc", "_netrc", ".git-credentials", ".pgpass", ".pypirc",
        ".htpasswd", "terraform.tfstate",
    ];
    const EXTENSIONS: &[&str] = &[".pfx", ".p12", ".jks", ".keystore", ".kdbx", ".ppk"];
    // A chave de debug do Android é pública e costuma ser versionada.
    name != "debug.keystore"
        && (NAMES.contains(&name.as_str()) || EXTENSIONS.iter().any(|extension| name.ends_with(extension)))
}

/// Gerados por ferramenta: cheios de hashes que parecem segredos genéricos.
fn is_generated(path: &str) -> bool {
    let name = file_name(path);
    name.ends_with(".lock") || name.ends_with(".min.js") || name.ends_with(".min.css") || name.ends_with(".map")
        || name.ends_with(".svg") || matches!(name.as_str(), "package-lock.json" | "pnpm-lock.yaml" | "go.sum" | "packages.lock.json")
}

fn is_config(path: &str) -> bool {
    let name = file_name(path);
    name.starts_with(".env")
        || [".env", ".properties", ".ini", ".cfg", ".conf", ".yml", ".yaml", ".toml"].iter().any(|end| name.ends_with(end))
}

fn mask(value: &str) -> String {
    let shown = if value.chars().count() >= 12 { 4 } else { 2 };
    format!("{}••••••", value.chars().take(shown).collect::<String>())
}

/// (regra, valor) de cada segredo da linha.
fn scan_line<'a>(path: &str, line: &'a str) -> Vec<(&'static str, &'a str)> {
    if line.contains("gitleaks:allow") || line.contains("devbrook:allow") {
        return vec![];
    }
    let rules = rules();
    let mut found: Vec<(&'static str, &str)> = Vec::new();
    for index in rules.set.matches(line) {
        if let Some(captures) = rules.tokens[index].captures(line) {
            let value = captures.get(1).or_else(|| captures.get(0)).map(|m| m.as_str()).unwrap_or_default();
            if !value.to_uppercase().contains("EXAMPLE") {
                found.push((TOKEN_RULES[index].0, value));
            }
        }
    }
    if !found.is_empty() {
        return found;
    }
    if let Some(captures) = rules.url.captures(line) {
        let host = &captures[2];
        // Credencial de desenvolvimento apontando para a própria máquina.
        let local = host == "localhost" || host.starts_with("127.") || host == "0.0.0.0" || host == "[";
        let value = captures.get(1).unwrap().as_str();
        if !local && !is_placeholder(value) && !matches!(value.to_lowercase().as_str(), "password" | "pass" | "senha") {
            return vec![("url_password", value)];
        }
    }
    if is_generated(path) {
        return vec![];
    }
    if let Some(value) = rules.connection.captures(line).and_then(|captures| captures.get(1)) {
        let lower = line.to_lowercase();
        if !is_placeholder(value.as_str()) && !lower.contains("localhost") && !lower.contains("127.0.0.1") {
            return vec![("connection_string", value.as_str())];
        }
    }
    let plain = is_config(path).then(|| rules.plain.captures(line)).flatten();
    for captures in [rules.quoted.captures(line), plain].into_iter().flatten() {
        let value = captures.get(1).unwrap().as_str();
        if looks_secret(value) {
            return vec![("generic", value)];
        }
    }
    vec![]
}

fn finding_id(rule: &str, file: &str, value: &str) -> String {
    // Hash do git: estável entre versões do app.
    Oid::hash_object(ObjectType::Blob, format!("{rule}\0{file}\0{value}").as_bytes())
        .map(|oid| oid.to_string())
        .unwrap_or_default()
}

fn ignored_path(repo: &Repository) -> PathBuf {
    // Dentro do `.git`: vale para todos os worktrees e nunca é versionado.
    repo.commondir().join(IGNORED_FILE)
}

fn scan_blocking(repo_path: &str, amend: bool) -> Result<Vec<SecretFinding>, String> {
    let repo = Repository::open(repo_path).map_err(|e| e.to_string())?;
    // Concluir merge, rebase, cherry-pick ou revert traz conteúdo que já está no histórico.
    if repo.state() != RepositoryState::Clean {
        return Ok(vec![]);
    }
    let head = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
    // No amend o commit inteiro será refeito: ainda dá tempo de tirar o que ele já tinha.
    let base = match (head, amend) {
        (Some(commit), true) => commit.parent(0).ok(),
        (head, _) => head,
    };
    let tree = base.map(|commit| commit.tree()).transpose().map_err(|e| e.to_string())?;
    let mut index = repo.index().map_err(|e| e.to_string())?;
    index.read(true).map_err(|e| e.to_string())?;

    let mut options = DiffOptions::new();
    options.context_lines(0).max_size(MAX_SCANNED_FILE);
    let mut diff = repo
        .diff_tree_to_index(tree.as_ref(), Some(&index), Some(&mut options))
        .map_err(|e| e.to_string())?;
    // Arquivo só movido não é conteúdo novo.
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(|e| e.to_string())?;

    let ignored: HashSet<String> = std::fs::read_to_string(ignored_path(&repo))
        .unwrap_or_default()
        .lines()
        .map(|line| line.trim().to_string())
        .collect();
    let findings: RefCell<Vec<SecretFinding>> = RefCell::new(Vec::new());
    let seen: RefCell<HashSet<String>> = RefCell::new(ignored);
    let push = |finding: SecretFinding| {
        if findings.borrow().len() < MAX_FINDINGS && seen.borrow_mut().insert(finding.id.clone()) {
            findings.borrow_mut().push(finding);
        }
    };
    let path_of = |delta: &git2::DiffDelta| {
        delta.new_file().path_bytes().map(|bytes| String::from_utf8_lossy(bytes).to_string()).unwrap_or_default()
    };

    diff.foreach(
        &mut |delta, _| {
            if !matches!(delta.status(), Delta::Added | Delta::Modified | Delta::Renamed | Delta::Copied | Delta::Typechange) {
                return true;
            }
            let file = path_of(&delta);
            // Um sensível que já é versionado foi uma escolha do time; só avisa quando entra.
            if matches!(delta.status(), Delta::Added | Delta::Copied) && is_sensitive_file(&file) {
                push(SecretFinding {
                    id: finding_id("sensitive_file", &file, ""),
                    kind: "file".into(), rule: "sensitive_file".into(), file: file.clone(),
                    line: None, preview: None, size: None,
                });
            }
            // O tamanho vem do objeto: `size()` do diff pode vir zerado.
            let size = repo.odb().and_then(|odb| odb.read_header(delta.new_file().id())).map(|header| header.0 as u64).unwrap_or(0);
            if size > LARGE_FILE && delta.new_file().id() != delta.old_file().id() {
                push(SecretFinding {
                    id: finding_id("large_file", &file, ""),
                    kind: "large".into(), rule: "large_file".into(), file,
                    line: None, preview: None, size: Some(size),
                });
            }
            true
        },
        None,
        None,
        Some(&mut |delta, _, line| {
            if line.origin() != '+' {
                return true;
            }
            let content = line.content();
            let text = String::from_utf8_lossy(&content[..content.len().min(MAX_LINE)]);
            let file = path_of(&delta);
            for (rule, value) in scan_line(&file, text.trim_end()) {
                push(SecretFinding {
                    id: finding_id(rule, &file, value),
                    kind: "secret".into(), rule: rule.into(), file: file.clone(),
                    line: line.new_lineno(), preview: (rule != "private_key").then(|| mask(value)), size: None,
                });
            }
            true
        }),
    )
    .map_err(|e| e.to_string())?;
    Ok(findings.into_inner())
}

fn ignore_blocking(repo_path: &str, ids: &[String]) -> Result<(), String> {
    let repo = Repository::open(repo_path).map_err(|e| e.to_string())?;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(ignored_path(&repo))
        .map_err(|e| e.to_string())?;
    for id in ids.iter().filter(|id| id.chars().all(|c| c.is_ascii_hexdigit())) {
        writeln!(file, "{id}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// O que há de suspeito nas mudanças preparadas. `amend`: inclui o commit que será refeito.
#[tauri::command]
pub async fn scan_staged_secrets(repo_path: String, amend: bool) -> Result<Vec<SecretFinding>, String> {
    blocking(move || scan_blocking(&repo_path, amend)).await
}

/// Não avisa mais sobre estes achados neste repositório (só nesta máquina).
#[tauri::command]
pub async fn ignore_secret_findings(repo_path: String, ids: Vec<String>) -> Result<(), String> {
    blocking(move || ignore_blocking(&repo_path, &ids)).await
}

#[cfg(test)]
mod tests {
    use super::super::operation::tests::TestRepo;
    use super::*;

    // Os segredos de teste são montados em partes: inteiros, o próprio código-fonte
    // seria barrado por esta verificação e pela proteção de push do GitHub.
    fn github() -> String {
        format!("ghp{}{}", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8")
    }
    fn scan(repo: &TestRepo) -> Vec<SecretFinding> {
        scan_blocking(repo.path(), false).unwrap()
    }
    fn stage(repo: &TestRepo, file: &str, text: &str) {
        if let Some(parent) = repo.0.join(file).parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        repo.resolve(file, text);
    }
    fn rule(path: &str, line: &str) -> Option<&'static str> {
        scan_line(path, line).first().map(|found| found.0)
    }

    #[test]
    fn detects_known_tokens() {
        let cases = [
            ("GitHub", github()),
            ("AWS", format!("AKI{}", "AQ7XK2M9PL4TR8WZ5")),
            ("Slack", format!("xox{}", "b-1234567890-abcdefghij")),
            ("Stripe", format!("sk_{}", "live_4eC39HqLyjWDarjtT1zdp7dc")),
            ("Anthropic", format!("sk-{}", "ant-api03-abcdefghijklmnopqrst")),
            ("Google", format!("AIz{}", "aSyA1234567890abcdefghijklmnopqrstuv")),
            ("private_key", format!("-----BEGIN {} KEY-----", "RSA PRIVATE")),
        ];
        for (expected, token) in cases {
            assert_eq!(rule("src/a.ts", &format!("const x = '{token}';")), Some(expected), "{expected}");
        }
        assert_eq!(rule("a.env", &format!("AWS=AKI{}", "AIOSFODNN7EXAMPLE")), None);
    }

    #[test]
    fn detects_passwords_by_context() {
        let value = ["Xk9", "mQ2v", "Lp7"].concat();
        assert_eq!(rule("a.ts", &format!("const dbPassword = \"{value}\";")), Some("generic"));
        assert_eq!(rule("a.json", &format!("  \"apiKey\": \"{value}\",")), Some("generic"));
        assert_eq!(rule("app.yml", &format!("  senha: {value}")), Some("generic"));
        assert_eq!(rule(".env", &format!("export DB_PASSWORD={value} # prod")), Some("generic"));
        assert_eq!(rule("a.cs", &format!("Server=db.empresa.com;Database=x;User=sa;Password={value};")), Some("connection_string"));
        assert_eq!(rule("a.ts", &format!("postgres://app:{value}@db.empresa.com/x")), Some("url_password"));
    }

    #[test]
    fn avoids_common_false_alarms() {
        for (path, line) in [
            ("a.ts", "const token = await getToken();"),
            ("a.ts", "const password = process.env.DB_PASSWORD;"),
            ("a.ts", "password: \"${DB_PASSWORD_2024}\""),
            ("pt.json", "\"enter_password\": \"Informe-sua-senha\","),
            ("a.env", "API_KEY=your_api_key_1234"),
            ("a.env", "API_KEY=<sua-chave-123>"),
            ("a.ts", "postgres://postgres:postgres1@localhost:5432/dev"),
            ("a.cs", "Server=localhost;User=sa;Password=Dev12345;"),
            ("package-lock.json", "\"token\": \"a8f5f167f44f4964e6c998dee827110c\""),
            ("a.yml", "token: ${{ secrets.GITHUB_TOKEN_1 }}"),
            ("a.ts", "tokenType = 'aaaaaaaaaaaa1'; // devbrook:allow"),
            ("a.css", ".token-keyword-2024 { color: red }"),
        ] {
            assert_eq!(rule(path, line), None, "{line}");
        }
    }

    #[test]
    fn own_source_is_clean() {
        for (path, text) in [("secrets.rs", include_str!("secrets.rs"))] {
            for line in text.lines() {
                assert!(scan_line(path, line).is_empty(), "{line}");
            }
        }
    }

    #[test]
    fn only_new_staged_lines_are_reported() {
        let repo = TestRepo::new();
        repo.commit("velho.ts", &format!("a = '{}'\n", github()), "já no histórico");
        stage(&repo, "velho.ts", &format!("a = '{}'\nb = 1\n", github()));
        // Fora do stage também não conta.
        repo.write("solto.ts", &github());
        assert!(scan(&repo).is_empty());

        repo.git(&["mv", "velho.ts", "movido.ts"]);
        assert!(scan(&repo).is_empty());

        stage(&repo, "src/novo.ts", &format!("um\ndois\nx = '{}'\n", github()));
        let found = scan(&repo);
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].file.as_str(), found[0].line), ("src/novo.ts", Some(3)));
        let preview = found[0].preview.clone().unwrap();
        assert!(preview.starts_with("ghp_") && preview.chars().count() == 10);
    }

    #[test]
    fn works_before_first_commit_and_on_amend() {
        let repo = TestRepo::new();
        stage(&repo, "a.ts", &github());
        repo.git(&["commit", "-q", "-m", "com segredo"]);
        assert!(scan(&repo).is_empty());
        assert_eq!(scan_blocking(repo.path(), true).unwrap().len(), 1);

        repo.git(&["checkout", "-q", "--orphan", "vazia"]);
        assert_eq!(scan(&repo).len(), 1);
    }

    #[test]
    fn sensitive_and_large_files() {
        let repo = TestRepo::new();
        for file in [".env", "config/.env.production", ".env.example", "certs/app.pfx", "android/debug.keystore"] {
            stage(&repo, file, "X=1\n");
        }
        std::fs::write(repo.0.join("grande.bin"), vec![0u8; LARGE_FILE as usize + 1]).unwrap();
        repo.git(&["add", "grande.bin"]);
        let mut found: Vec<(String, String)> = scan(&repo).into_iter().map(|f| (f.kind, f.file)).collect();
        found.sort();
        let expected = [("file", ".env"), ("file", "certs/app.pfx"), ("file", "config/.env.production"), ("large", "grande.bin")];
        assert_eq!(found, expected.map(|(kind, file)| (kind.to_string(), file.to_string())));
        // Já versionado: mudar o conteúdo não avisa de novo.
        repo.git(&["commit", "-q", "-m", "x"]);
        stage(&repo, ".env", "X=2\n");
        assert!(scan(&repo).is_empty());
    }

    #[test]
    fn ignored_findings_stay_quiet() {
        let repo = TestRepo::new();
        stage(&repo, "a.ts", &github());
        let ids: Vec<String> = scan(&repo).into_iter().map(|finding| finding.id).collect();
        ignore_blocking(repo.path(), &ids).unwrap();
        assert!(scan(&repo).is_empty());
        // Outro valor no mesmo arquivo avisa.
        stage(&repo, "a.ts", &github().replace("a1B2", "z9Y8"));
        assert_eq!(scan(&repo).len(), 1);
    }

    #[test]
    fn merge_in_progress_is_not_scanned() {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "outra"]);
        repo.commit("s.ts", &github(), "s");
        repo.git(&["checkout", "-q", "main"]);
        repo.git(&["merge", "-q", "--no-ff", "--no-commit", "outra"]);
        assert!(scan(&repo).is_empty());
    }
}
