import { For, Show, createMemo } from "solid-js";
import { commitColors, isCommitType, TAG_MAPPING } from "../../utils/file";

interface Props {
  message: string;
  class?: string;
  canClickOnCard?: boolean;
  onClickCard?: (cardId: string) => void;
}

interface ParsedCommitMessage {
  isMerge: boolean;
  /** Commit de versão ("v2.0.0", "2.0.0 - notas"): a versão aparece em destaque. */
  version?: string | null;
  mergeLabel?: string;
  branchName?: string;
  type?: string | null;
  scope?: string | null;
  mainContent?: string;
  fullMessage?: string;
}

/** Cor das versões (v2.0.0) nas mensagens de commit. */
const VERSION_CLASS = "font-semibold text-rose-600 dark:text-rose-400";

const CommitMessage = (props: Props) => {
  const parsed = createMemo<ParsedCommitMessage>(() => {
    const msg = (props.message || "").trim();

    const pullRequestMatch = msg.match(/^Merge pull request\s+#?(\d+)\s+from\s+(.+)$/i);
    if (pullRequestMatch) {
      return {
        isMerge: true,
        mergeLabel: `PR #${pullRequestMatch[1]}`,
        branchName: pullRequestMatch[2],
      };
    }

    const providerPullRequestMatch = msg.match(/^Merged?\s+PR\s+#?(\d+)\s*:?\s*(.*)$/i);
    if (providerPullRequestMatch) {
      return {
        isMerge: true,
        mergeLabel: `PR #${providerPullRequestMatch[1]}`,
        branchName: providerPullRequestMatch[2] || "pull request",
      };
    }

    const branchMergeMatch = msg.match(/^Merge (?:remote-tracking )?branch\s+'([^']+)'/i);
    if (branchMergeMatch) {
      return {
        isMerge: true,
        mergeLabel: "branch",
        branchName: branchMergeMatch[1],
      };
    }

    // Commit de versão: "v2.0.0", "2.0.0", "v2.0.0-beta.1 - notas da versão".
    const versionMatch = msg.match(/^(v\d+\.\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?|\d+\.\d+\.\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?)(?=$|\s|:)\s*(?:[:–—-]\s*)?(.*)$/i);
    if (versionMatch) {
      return {
        isMerge: false,
        version: versionMatch[1],
        mainContent: versionMatch[2],
        fullMessage: msg,
      };
    }

    // Aceita tanto "feat(scope): mensagem" quanto "feat: (scope): mensagem".
    const malformedTagMatch = msg.match(/^([\w-]+)\s*:(?!\/\/)\s*\(([^)]+)\)\s*:?[ \t]*(.*)$/);
    const conventionalTagMatch = msg.match(/^([\w-]+)(?:\(([^)]+)\))?\s*:(?!\/\/)\s*(.*)$/);
    const rawTagMatch = malformedTagMatch || conventionalTagMatch;
    const tagMatch = rawTagMatch && isCommitType(rawTagMatch[1]) ? rawTagMatch : null;

    let type = tagMatch ? tagMatch[1] : null;
    if (type) {
      const lowerType = type.toLowerCase();
      type = TAG_MAPPING[lowerType] || lowerType;
    }

    return {
      isMerge: false,
      type,
      scope: tagMatch ? tagMatch[2] : null,
      mainContent: tagMatch ? tagMatch[3] : msg,
      fullMessage: msg,
    };
  });

  const renderContentWithCards = (text: string) => {
    // Cards (#123) e versões no meio do texto ("release v2.0.0").
    const parts = text.split(/(#\d+|\bv\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.]+)?\b)/g);
    return (
      <For each={parts}>
        {(part) => (
          <Show when={/^#\d+$/.test(part)} fallback={
            <Show when={/^v\d+\.\d+/.test(part)} fallback={<span>{part}</span>}>
              <span class={VERSION_CLASS}>{part}</span>
            </Show>
          }>
            <span
              onClick={(e) => {
                if (!props.canClickOnCard) return;
                e.stopPropagation();
                props.onClickCard?.(part.replace("#", ""));
              }}
              class={`text-blue-600 dark:text-blue-400 font-medium ${
                props.canClickOnCard ? "cursor-pointer hover:underline" : ""
              }`}
            >
              {part}
            </span>
          </Show>
        )}
      </For>
    );
  };

  return (
    <div class={`${props.class ?? "text-sm font-mono"}`}>
      <Show 
        when={!parsed().isMerge} 
        fallback={
          <div class="flex min-w-0 items-center gap-1 font-mono text-sm">
            <span class="shrink-0 font-bold text-fuchsia-500 dark:text-fuchsia-400">merge:</span>
            <span class="shrink-0">{parsed().mergeLabel}</span>
            <span class="truncate text-gray-600 dark:text-gray-300">· {parsed().branchName}</span>
          </div>
        }
      >
        <Show when={parsed().version}>
          <span class={`${VERSION_CLASS} inline-flex items-center gap-1`} title={parsed().version!}>
            <i class="fa-solid fa-tag text-[0.8em]" aria-hidden="true"></i>{parsed().version}
          </span>
          <Show when={parsed().mainContent}>
            {" "}{renderContentWithCards(parsed().mainContent!)}
          </Show>
        </Show>
        <Show when={!parsed().version && parsed().type} fallback={<Show when={!parsed().version}>{renderContentWithCards(parsed().fullMessage || "")}</Show>}>
          <span class={commitColors[parsed().type!] || "text-gray-500 dark:text-gray-400"}>{parsed().type}</span>
          <Show when={parsed().scope}>
            <span class="text-gray-500 dark:text-gray-400">({parsed().scope})</span>
          </Show>
          <span class={commitColors[parsed().type!] || "text-gray-500 dark:text-gray-400"}>:</span>{" "}
          {renderContentWithCards(parsed().mainContent!)}
        </Show>
      </Show>
    </div>
  );
};

export default CommitMessage;