//! Runner de testes Python (pytest).
//!
//! Usa o Python do ambiente virtual do projeto quando existe (`.venv`, `venv`,
//! `env`), senão o do PATH. Com cobertura, roda o pytest dentro do coverage.py
//! (`python -m coverage run --branch -m pytest`) e depois gera o XML Cobertura
//! na pasta temporária do repositório.

use crate::models::test::{TestCase, TestFile};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;
use super::process::{clear_process, hide_console, take_stderr, take_stdout, track_child, wait_for_exit};

#[derive(Clone, Serialize)]
pub struct Payload {
    pub file: String,
    pub status: String,
    pub name: String,
    pub error: Option<String>,
}

fn emit_line(window: &tauri::WebviewWindow, line: String) {
    let _ = window.emit(
        "test-event",
        Payload { file: "PYTHON".into(), status: "running".into(), name: line, error: None },
    );
}

fn emit_finished(window: &tauri::WebviewWindow, stopped: bool, error: Option<String>) {
    let _ = window.emit(
        "test-event",
        Payload {
            file: "SYSTEM".into(),
            status: "finished".into(),
            name: if stopped { "PROCESS_STOPPED" } else { "PROCESS_FINISHED" }.into(),
            error,
        },
    );
}

const SKIP_DIRS: &[&str] = &[
    ".git", ".venv", "venv", "env", "node_modules", "__pycache__", ".tox", ".nox", "build", "dist", ".mypy_cache",
    ".pytest_cache", "site-packages",
];

/// Python do ambiente virtual do projeto, se houver; senão o do PATH.
pub fn python_executable(project_path: &str) -> PathBuf {
    let root = Path::new(project_path);
    for venv in [".venv", "venv", "env"] {
        let candidate = if cfg!(target_os = "windows") {
            root.join(venv).join("Scripts").join("python.exe")
        } else {
            root.join(venv).join("bin").join("python")
        };
        if candidate.exists() {
            return candidate;
        }
    }
    PathBuf::from(if cfg!(target_os = "windows") { "python" } else { "python3" })
}

fn is_test_file(name: &str) -> bool {
    name.ends_with(".py") && (name.starts_with("test_") || name.ends_with("_test.py"))
}

/// Projeto Python com testes pytest/unittest (usado na detecção de runners).
pub fn has_python_tests(project_path: &Path) -> bool {
    let has_project_file = ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "pytest.ini", "tox.ini", "Pipfile"]
        .iter()
        .any(|f| project_path.join(f).exists());
    if !has_project_file {
        return false;
    }
    WalkDir::new(project_path)
        .max_depth(4)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_type().is_dir() || !SKIP_DIRS.contains(&e.file_name().to_string_lossy().as_ref()))
        .filter_map(Result::ok)
        .any(|e| e.file_type().is_file() && is_test_file(&e.file_name().to_string_lossy()))
}

/// Testes de um arquivo: funções `test_*` no módulo e métodos `test_*` de classes `Test*`.
pub fn parse_python_tests(content: &str) -> Vec<TestCase> {
    let class_re = Regex::new(r"^class\s+(Test\w*)\s*[(:]").unwrap();
    let func_re = Regex::new(r"^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(").unwrap();
    let mut tests = Vec::new();
    let mut current_class: Option<String> = None;
    for line in content.lines() {
        if let Some(c) = class_re.captures(line) {
            current_class = Some(c[1].to_string());
            continue;
        }
        // Qualquer outra definição no nível do módulo (inclusive outra classe) encerra a classe.
        if !line.starts_with(char::is_whitespace) && !line.trim().is_empty() && !line.starts_with('#') && !line.starts_with('@') {
            current_class = None;
        }
        if let Some(c) = func_re.captures(line) {
            let indented = !c[1].is_empty();
            let name = c[2].to_string();
            match (&current_class, indented) {
                (Some(class), true) => tests.push(TestCase { name: format!("{class}::{name}"), suite: class.clone() }),
                (_, false) => tests.push(TestCase { name, suite: String::new() }),
                _ => {}
            }
        }
    }
    tests
}

#[tauri::command]
pub async fn get_python_test_files(project_path: String) -> Result<Vec<TestFile>, String> {
    let root = PathBuf::from(&project_path);
    let mut files = Vec::new();
    let walker = WalkDir::new(&root)
        .max_depth(8)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_type().is_dir() || !SKIP_DIRS.contains(&e.file_name().to_string_lossy().as_ref()));
    for entry in walker.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().to_string();
        if !entry.file_type().is_file() || !is_test_file(&name) {
            continue;
        }
        let content = fs::read_to_string(entry.path()).unwrap_or_default();
        let tests = parse_python_tests(&content);
        if tests.is_empty() {
            continue;
        }
        let rel = entry.path().strip_prefix(&root).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/");
        let label = name.trim_end_matches(".py").to_string();
        // A suíte na tela é o arquivo (como o pytest agrupa).
        let tests = tests
            .into_iter()
            .map(|t| TestCase { name: t.name, suite: label.clone() })
            .collect();
        files.push(TestFile { name: label.clone(), path: rel, label, tests });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

#[tauri::command]
pub async fn run_python_tests(
    app: AppHandle,
    project_path: String,
    test_file: Option<String>,
    test_name: Option<String>,
    coverage: Option<bool>,
) -> Result<String, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Janela principal não encontrada".to_string())?;
    let window_clone = window.clone();

    thread::spawn(move || {
        let python = python_executable(&project_path);
        let coverage_dir = coverage
            .unwrap_or(false)
            .then(|| super::coverage::prepare_coverage_dir(&project_path, "python"));

        let mut command = Command::new(&python);
        if let Some(dir) = coverage_dir.as_ref() {
            command.env("COVERAGE_FILE", dir.join(".coverage"));
            // --source=. limita a medição ao projeto (respeita .coveragerc/pyproject).
            command.args(["-m", "coverage", "run", "--branch", "--source=.", "-m", "pytest"]);
        } else {
            command.args(["-m", "pytest"]);
        }
        // -v: uma linha por teste (o parser da tela lê essas linhas); -rA: resumo com o motivo das falhas.
        command.args(["-v", "-rfE", "--color=no", "-p", "no:cacheprovider"]);
        if let Some(file) = test_file.filter(|f| !f.is_empty()) {
            match test_name.filter(|n| !n.is_empty()) {
                // "Classe::metodo" ou "funcao" -> nó exato do pytest
                Some(name) => command.arg(format!("{file}::{name}")),
                None => command.arg(file),
            };
        }
        command
            .current_dir(&project_path)
            .env("PYTHONUNBUFFERED", "1")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        hide_console(&mut command);
        let child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                emit_line(&window_clone, format!("Falha ao iniciar o Python ({}): {}", python.display(), error));
                emit_finished(&window_clone, false, Some(error.to_string()));
                return;
            }
        };

        let process = track_child(child);
        let stdout_thread = take_stdout(&process).ok().flatten().map(|stdout| {
            let window = window_clone.clone();
            thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    emit_line(&window, line);
                }
            })
        });
        let stderr_thread = take_stderr(&process).ok().flatten().map(|stderr| {
            let window = window_clone.clone();
            thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    emit_line(&window, line);
                }
            })
        });

        let result = wait_for_exit(&process).ok();
        clear_process(&process);
        let stopped = result.as_ref().map(|r| r.stopped).unwrap_or(false);
        if !stopped {
            if let Some(t) = stdout_thread {
                let _ = t.join();
            }
            if let Some(t) = stderr_thread {
                let _ = t.join();
            }
        }

        // Converte os dados do coverage.py em XML (mesmo com testes falhando).
        if let (false, Some(dir)) = (stopped, coverage_dir.as_ref()) {
            if dir.join(".coverage").exists() {
                let mut xml = Command::new(&python);
                xml.args(["-m", "coverage", "xml", "-q", "-o"])
                    .arg(dir.join("coverage.xml"))
                    .env("COVERAGE_FILE", dir.join(".coverage"))
                    .current_dir(&project_path);
                hide_console(&mut xml);
                match xml.output() {
                    Ok(out) if !out.status.success() => {
                        for line in String::from_utf8_lossy(&out.stderr).lines() {
                            emit_line(&window_clone, line.to_string());
                        }
                    }
                    Err(error) => emit_line(&window_clone, format!("coverage xml: {error}")),
                    _ => {}
                }
            }
        }

        emit_finished(&window_clone, stopped, None);
    });

    Ok("Execução Python iniciada".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pytest_functions_and_classes() {
        let src = "import pytest\n\ndef helper():\n    pass\n\ndef test_add():\n    assert 1\n\n@pytest.mark.slow\nasync def test_async():\n    pass\n\nclass TestCalc:\n    def setup_method(self):\n        pass\n\n    def test_sub(self):\n        pass\n\n    @pytest.mark.parametrize('x', [1])\n    def test_mul(self, x):\n        pass\n\nclass Helper:\n    def test_not_collected(self):\n        pass\n\ndef test_last():\n    pass\n";
        let tests: Vec<String> = parse_python_tests(src).into_iter().map(|t| t.name).collect();
        assert_eq!(tests, vec!["test_add", "test_async", "TestCalc::test_sub", "TestCalc::test_mul", "test_last"]);
    }

    #[test]
    fn detects_python_projects() {
        let dir = std::env::temp_dir().join(format!("devbrook-py-{}", std::process::id()));
        fs::create_dir_all(dir.join("tests")).unwrap();
        fs::create_dir_all(dir.join(".venv/lib")).unwrap();
        fs::write(dir.join(".venv/lib/test_x.py"), "def test_x(): pass").unwrap();
        assert!(!has_python_tests(&dir), "sem arquivo de projeto");
        fs::write(dir.join("requirements.txt"), "pytest").unwrap();
        assert!(!has_python_tests(&dir), "teste dentro do .venv não conta");
        fs::write(dir.join("tests/test_calc.py"), "def test_a(): pass").unwrap();
        assert!(has_python_tests(&dir));
        fs::remove_dir_all(dir).ok();
    }
}
