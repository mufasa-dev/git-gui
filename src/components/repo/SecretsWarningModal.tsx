import { For, Show } from "solid-js";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";
import type { SecretFinding } from "../../services/gitService";

type Props = {
  /** `null` = fechado. */
  findings: SecretFinding[] | null;
  busy: boolean;
  onOpenFile: (file: string) => void;
  onUnstage: (file: string) => void;
  /** Adiciona ao .gitignore e tira do commit. */
  onIgnoreFile: (file: string) => void;
  /** Não avisar mais sobre este achado neste repositório. */
  onDismiss: (finding: SecretFinding) => void;
  onCommitAnyway: () => void;
  onClose: () => void;
};

const actionClass =
  "rounded-md px-2 py-1 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-200 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-700";

/** GitHub e outros provedores recusam arquivos a partir daqui. */
const PROVIDER_LIMIT = 100 * 1024 * 1024;

export default function SecretsWarningModal(props: Props) {
  const { t } = useApp();
  const tr = () => t("secrets");

  /** Um cartão por arquivo: tirar do commit vale para o arquivo inteiro. */
  const files = () => {
    const groups = new Map<string, SecretFinding[]>();
    for (const finding of props.findings ?? []) {
      groups.set(finding.file, [...(groups.get(finding.file) ?? []), finding]);
    }
    return [...groups.entries()];
  };

  const describe = (finding: SecretFinding) => {
    switch (finding.rule) {
      case "sensitive_file": return tr().sensitive_file;
      case "large_file": {
        const size = `${((finding.size ?? 0) / 1024 / 1024).toFixed(0)} MB`;
        return ((finding.size ?? 0) >= PROVIDER_LIMIT ? tr().too_large_file : tr().large_file).replace("{{size}}", size);
      }
      case "private_key": return tr().private_key;
      case "url_password": return tr().url_password;
      case "connection_string": return tr().connection_string;
      case "generic": return tr().generic;
      default: return tr().token.replace("{{service}}", finding.rule);
    }
  };

  return (
    <Dialog
      open={!!props.findings}
      title={tr().title}
      icon="fa-solid fa-shield-halved"
      iconColor="text-amber-600 dark:text-amber-300"
      width="min(680px, 94vw)"
      bodyClass="p-0"
      onClose={() => !props.busy && props.onClose()}
    >
      <div class="text-gray-700 dark:text-gray-200">
        <p class="border-b border-gray-200 px-5 py-3 text-sm leading-6 dark:border-gray-700">{tr().description}</p>

        <div class="max-h-[50vh] space-y-2 overflow-y-auto p-3">
          <For each={files()}>
            {([file, findings]) => (
              <section class="rounded-xl border border-gray-200 px-3 py-2 dark:border-gray-700">
                <div class="flex min-w-0 flex-wrap items-center gap-x-2">
                  <button
                    type="button"
                    class="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:text-blue-600 hover:underline dark:hover:text-blue-300"
                    title={`${tr().see_changes}: ${file}`}
                    onClick={() => props.onOpenFile(file)}
                  >
                    {file}
                  </button>
                  <Show when={findings.some((finding) => finding.kind !== "secret")}>
                    <button type="button" class={actionClass} disabled={props.busy} title={tr().gitignore_hint} onClick={() => props.onIgnoreFile(file)}>
                      <i class="fa-solid fa-eye-slash mr-1"></i>{tr().gitignore}
                    </button>
                  </Show>
                  <button type="button" class={actionClass} disabled={props.busy} title={tr().unstage_hint} onClick={() => props.onUnstage(file)}>
                    <i class="fa-solid fa-minus mr-1"></i>{tr().unstage}
                  </button>
                </div>
                <ul>
                  <For each={findings}>
                    {(finding) => (
                      <li class="flex min-w-0 items-center gap-2 py-0.5 text-xs">
                        <i class={`fa-solid w-4 shrink-0 text-center text-amber-500 ${finding.kind === "large" ? "fa-weight-hanging" : finding.kind === "file" ? "fa-file-shield" : "fa-key"}`} aria-hidden="true"></i>
                        <span class="min-w-0 flex-1 truncate">
                          {describe(finding)}
                          <Show when={finding.line}>
                            <span class="text-gray-500 dark:text-gray-400"> · {tr().line.replace("{{line}}", String(finding.line))}</span>
                          </Show>
                          <Show when={finding.preview}>
                            <code class="ml-2 rounded bg-gray-100 px-1.5 py-0.5 dark:bg-gray-900">{finding.preview}</code>
                          </Show>
                        </span>
                        <button type="button" class={actionClass} disabled={props.busy} title={tr().dismiss_hint} onClick={() => props.onDismiss(finding)}>
                          {tr().dismiss}
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            )}
          </For>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/40">
          <p class="min-w-0 flex-1 text-xs text-gray-500 dark:text-gray-400">{tr().rotate_hint}</p>
          <button
            type="button"
            class="rounded-lg px-4 py-2 text-sm font-semibold text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
            disabled={props.busy}
            onClick={props.onCommitAnyway}
          >
            {tr().commit_anyway}
          </button>
          <button
            type="button"
            class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
            disabled={props.busy}
            onClick={props.onClose}
          >
            {tr().review}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
