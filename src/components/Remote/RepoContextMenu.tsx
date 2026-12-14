import { Show } from "solid-js";
import { Portal } from "solid-js/web";
import { invoke } from "@tauri-apps/api/core";
import ContextMenu, { type ContextMenuItem } from "../ui/ContextMenu";
import { notify } from "../../utils/notifications";
import { useApp } from "../../context/AppContext";

/** Repositório remoto (GitHub ou Azure DevOps) sobre o qual o menu age. */
export type RemoteRepoTarget = {
  provider: "github" | "azure";
  /** Nome mostrado no topo do menu e copiado em "Copiar nome". */
  fullName: string;
  /** Página do repositório no navegador. */
  webUrl: string;
  /** URL usada no git clone. */
  cloneUrl: string;
};

export type RepoMenuState = { target: RemoteRepoTarget; x: number; y: number };

export function openInBrowser(url: string) {
  void invoke("open_browser", { url }).catch((error) => console.error("Não foi possível abrir o link:", error));
}

export function githubRepoTarget(repo: { url: string; nameWithOwner?: string; full_name?: string; name: string }): RemoteRepoTarget {
  const webUrl = repo.url.replace(/\.git$/, "").replace(/\/+$/, "");
  return {
    provider: "github",
    fullName: repo.nameWithOwner || repo.full_name || repo.name,
    webUrl,
    cloneUrl: `${webUrl}.git`,
  };
}

export function azureRepoTarget(repo: { url: string; name: string; project?: string | null }): RemoteRepoTarget {
  // No Azure DevOps a URL de clone (https://dev.azure.com/org/proj/_git/repo)
  // também é a página do repositório no navegador.
  const url = repo.url.replace(/\/+$/, "");
  return {
    provider: "azure",
    fullName: repo.project ? `${repo.project}/${repo.name}` : repo.name,
    webUrl: url,
    cloneUrl: url,
  };
}

/** Abre o menu a partir de um botão "⋯" (alinhado embaixo do botão). */
export function menuPositionFromButton(e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: rect.right, y: rect.bottom + 4 };
}

/**
 * Menu de contexto de um repositório remoto + camada invisível que fecha ao
 * clicar fora. `onClone` recebe a URL de clone (quem chama abre o modal).
 */
export default function RepoContextMenu(props: {
  state: RepoMenuState | null;
  onClose: () => void;
  onClone: (cloneUrl: string, target: RemoteRepoTarget) => void;
}) {
  const { t } = useApp();

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(t("repo_menu").copied, text);
    } catch {
      notify.error(t("repo_menu").copy_failed, text);
    }
  };

  const items = (target: RemoteRepoTarget): ContextMenuItem[] => {
    const m = t("repo_menu");
    const common: ContextMenuItem[] = [
      { label: m.open_in_browser, icon: "fa-solid fa-arrow-up-right-from-square", action: () => openInBrowser(target.webUrl) },
      { label: m.clone, icon: "fa-solid fa-download", hr: true, action: () => props.onClone(target.cloneUrl, target) },
      { label: m.copy_link, icon: "fa-solid fa-link", action: () => void copy(target.webUrl) },
    ];

    if (target.provider === "github") {
      return [
        ...common,
        { label: m.copy_clone_url, icon: "fa-solid fa-code-branch", action: () => void copy(target.cloneUrl) },
        { label: m.copy_clone_command, icon: "fa-solid fa-terminal", action: () => void copy(`git clone ${target.cloneUrl}`) },
        { label: m.copy_full_name, icon: "fa-regular fa-copy", hr: true, action: () => void copy(target.fullName) },
        { label: m.view_issues, icon: "fa-regular fa-circle-dot", action: () => openInBrowser(`${target.webUrl}/issues`) },
        { label: m.view_pull_requests, icon: "fa-solid fa-code-pull-request", action: () => openInBrowser(`${target.webUrl}/pulls`) },
        { label: m.view_actions, icon: "fa-regular fa-circle-play", action: () => openInBrowser(`${target.webUrl}/actions`) },
        { label: m.view_releases, icon: "fa-solid fa-tag", action: () => openInBrowser(`${target.webUrl}/releases`) },
      ];
    }

    // Azure DevOps: work items e pipelines ficam no nível do projeto.
    const projectUrl = target.webUrl.split("/_git/")[0];
    return [
      ...common,
      { label: m.copy_clone_command, icon: "fa-solid fa-terminal", action: () => void copy(`git clone ${target.cloneUrl}`) },
      { label: m.copy_full_name, icon: "fa-regular fa-copy", hr: true, action: () => void copy(target.fullName) },
      { label: m.view_pull_requests, icon: "fa-solid fa-code-pull-request", action: () => openInBrowser(`${target.webUrl}/pullrequests`) },
      { label: m.view_branches, icon: "fa-solid fa-code-branch", action: () => openInBrowser(`${target.webUrl}/branches`) },
      { label: m.view_work_items, icon: "fa-solid fa-list-check", action: () => openInBrowser(`${projectUrl}/_workitems`) },
      { label: m.view_pipelines, icon: "fa-solid fa-rocket", action: () => openInBrowser(`${projectUrl}/_build`) },
    ];
  };

  return (
    <Show when={props.state}>
      {(state) => (
        <>
          <Portal>
            <div
              class="fixed inset-0 z-[89]"
              onClick={props.onClose}
              onContextMenu={(e) => { e.preventDefault(); props.onClose(); }}
            />
          </Portal>
          <ContextMenu
            name={state().target.fullName}
            items={items(state().target)}
            position={{ x: state().x, y: state().y }}
            onClose={props.onClose}
          />
        </>
      )}
    </Show>
  );
}
