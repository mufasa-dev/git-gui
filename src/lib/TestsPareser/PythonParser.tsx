import { ParsedEvent } from "../../models/ProjectType.model";

const STATUS: Record<string, "pass" | "fail" | "skip"> = {
  PASSED: "pass",
  XPASS: "pass",
  FAILED: "fail",
  ERROR: "fail",
  SKIPPED: "skip",
  XFAIL: "skip",
};

/** "tests/test_calc.py" -> "test_calc" (a suíte na tela é o arquivo). */
const suiteOf = (file: string) => (file.split("/").pop() || file).replace(/\.py$/, "");

/**
 * Linhas do `pytest -v`:
 *   tests/test_calc.py::TestCalc::test_sub PASSED      [ 50%]
 * e do resumo `-rfE` (motivo da falha):
 *   FAILED tests/test_calc.py::TestCalc::test_sub - assert 2 == 3
 */
export const pythonParser = (line: string): ParsedEvent => {
  const result = line.match(/^(\S+?\.py)::(\S+)\s+(PASSED|FAILED|SKIPPED|ERROR|XFAIL|XPASS)\b/);
  if (result) {
    const [, file, test, status] = result;
    return {
      type: "RESULT",
      data: {
        name: `${suiteOf(file)} > ${test}`,
        status: STATUS[status],
        filePath: file,
        executionName: test,
        log: [],
      },
    };
  }

  const summary = line.match(/^(FAILED|ERROR)\s+(\S+?\.py)::(\S+?)(?:\s+-\s+(.*))?$/);
  if (summary) {
    const [, , file, test, reason] = summary;
    return {
      type: "RESULT",
      data: {
        name: `${suiteOf(file)} > ${test}`,
        status: "fail",
        filePath: file,
        executionName: test,
        log: reason ? [reason] : [line],
      },
    };
  }

  // "===== 1 failed, 2 passed in 0.03s ====="
  if (/^=+ .*\b(passed|failed|error|skipped|no tests ran)\b.* in [\d.]+s/.test(line)) {
    return { type: "FINISH" };
  }
  return { type: "LOG" };
};
