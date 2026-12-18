import { createResource, Show } from "solid-js";
import { azureService } from "../../services/azure";
import { githubService } from "../../services/github";
import { useApp } from "../../context/AppContext";

type RelatedItemRowProps = {
  id: string;
  relationType?: "Child" | "Parent" | string;
  organization: string;
  repoPath: string;
  provider?: string;
  onNavigate: (id: string | number) => void;
};

export default function RelatedItemRow(props: RelatedItemRowProps) {
  const { t } = useApp();
  const [itemData] = createResource(
    () => props.id,
    async (id) => {
      try {
        const details = props.provider === "github"
          ? await githubService.getTasksDetails(props.organization, props.repoPath, [id])
          : await azureService.getTasksDetails(props.organization, props.repoPath, [id]);
        return details?.[0] || { title: `Work Item #${id}` };
      } catch {
        return { title: `Work Item #${id}` };
      }
    }
  );

  const isParent = () => props.relationType === "Parent";

  return (
    <button
      type="button"
      onClick={() => props.onNavigate(props.id)}
      class="group flex w-full items-center gap-2.5 rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-left text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-gray-700 dark:bg-gray-800/60 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/10"
    >
      <i class="fa-solid fa-diagram-project text-blue-500" />
      <span class="font-mono font-bold text-gray-500 group-hover:text-blue-600 dark:group-hover:text-blue-400">#{props.id}</span>
      <Show when={!itemData.loading} fallback={
        <span class="h-3 flex-1 animate-pulse rounded bg-gray-200 dark:bg-gray-700" title={t("common").loading} />
      }>
        <span class="flex-1 truncate font-medium text-gray-700 group-hover:text-gray-900 dark:text-gray-300 dark:group-hover:text-white">
          {itemData()?.title}
        </span>
      </Show>
      <Show when={props.relationType === "Parent" || props.relationType === "Child"}>
        <span class={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${isParent()
          ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
          : "bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-400"}`}>
          {isParent() ? t("board").parent : t("board").child}
        </span>
      </Show>
      <i class="fa-solid fa-chevron-right text-[9px] text-gray-300 group-hover:text-blue-500" />
    </button>
  );
}
