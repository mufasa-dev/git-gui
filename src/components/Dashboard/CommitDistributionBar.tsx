import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import { INFERENCE_RULES, isCommitType, TAG_MAPPING, tagBaseColors } from "../../utils/file";
import Dialog from "../ui/Dialog";
import { useApp } from "../../context/AppContext";


// Função auxiliar para normalizar a tag
const normalizeTag = (tag: string): string => {
  const t = tag.toLowerCase();
  return TAG_MAPPING[t] || t;
};

const DOCS_PRIORITY_REGEX = /readme|changelog|documenta|\bdocs?\b|\.md\b/;
const INITIAL_COMMIT_REGEX = /^\s*(?:initial[\s_-]*commit|first[\s_-]*commit|init(?:ial)?\b|primeiro[\s_-]*commit|commit[\s_-]*inicial)/;

const inferTagFromMessage = (message: string): string => {
  const msg = message.toLowerCase();

  if (DOCS_PRIORITY_REGEX.test(msg)) return "docs";
  if (INITIAL_COMMIT_REGEX.test(msg)) return "chore";

  for (const [tag, keywords] of Object.entries(INFERENCE_RULES)) {
    if (keywords.some(kw => msg.includes(kw))) {
      return tag;
    }
  }
  
  return "other";
};

interface Commit {
  message: string;
  [key: string]: any;
}

interface Props {
  commits: Commit[];
}

const CommitTypeDistribution = (props: Props) => {

  const [isModalOpen, setIsModalOpen] = createSignal(false);
  const [hiddenTypes, setHiddenTypes] = createSignal<string[]>([]);
  const { t } = useApp();

  onMount(() => {
    const saved = localStorage.getItem("dev-brook-hidden-commit-types");
    if (saved) setHiddenTypes(JSON.parse(saved));
  });

  const toggleType = (type: string) => {
    const current = hiddenTypes();
    const next = current.includes(type) 
      ? current.filter(t => t !== type) 
      : [...current, type];
    
    setHiddenTypes(next);
    localStorage.setItem("dev-brook-hidden-commit-types", JSON.stringify(next));
  };

  const stats = createMemo(() => {
    const counts: Record<string, number> = {};
    let totalProcessed = 0;
    const hidden = hiddenTypes(); // Pega a lista de ocultos
    
    const tagRegex = /^(\w+)(?:\(([^)]+)\))?:(?!\/\/)\s*(.*)$/;

    props.commits.forEach((c) => {
      const msg = c.message || "";
      let type = "other";
      
      if (msg.startsWith("Merge branch") || msg.startsWith("Merge remote-tracking branch") || msg.startsWith("Merge pull request")) {
        type = "merge";
      } else {
        const match = msg.match(tagRegex);
        type = match && isCommitType(match[1]) ? normalizeTag(match[1]) : inferTagFromMessage(msg);
      }

      // FILTRO: Se o tipo for "other" ou estiver na lista de OCULTOS, ignoramos
      if (type !== "other" && !hidden.includes(type)) {
        counts[type] = (counts[type] || 0) + 1;
        totalProcessed++;
      }
    });

    if (totalProcessed === 0) return [];

    return Object.entries(counts)
      .map(([name, count]) => ({
        name,
        count,
        percent: (count / totalProcessed) * 100,
        color: tagBaseColors[name] || tagBaseColors.other
      }))
      .sort((a, b) => b.count - a.count);
  });

  const detectedTypes = createMemo(() => {
    const types = new Set<string>();
    const tagRegex = /^(\w+)(?:\(([^)]+)\))?:(?!\/\/)\s*(.*)$/;

    props.commits.forEach((c) => {
      const msg = c.message || "";
      let type = "other";

      if (msg.startsWith("Merge branch") || msg.startsWith("Merge remote-tracking branch") || msg.startsWith("Merge pull request")) {
        type = "merge";
      } else {
        const match = msg.match(tagRegex);
        type = match && isCommitType(match[1]) ? normalizeTag(match[1]) : inferTagFromMessage(msg);
      }

      if (type !== "other") {
        types.add(type);
      }
    });

    return Array.from(types).sort();
  });

  return (
    <div class="p-1 flex flex-col h-full bg-white dark:bg-gray-800 rounded-lg shadow-sm relative">
      <div class="flex items-center justify-between mb-5">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-chart-pie text-blue-400 text-xs"></i>
          <h3 class="font-bold text-gray-900 dark:text-white tracking-widest">
            {t('dashboard').commit_types}
          </h3>
        </div>
        
        <button 
          onClick={() => setIsModalOpen(true)}
          class="p-1.5 text-gray-400 hover:text-blue-500 transition-colors"
        >
          <i class="fa-solid fa-gear"></i>
        </button>
      </div>

      <Show 
        when={stats().length > 0} 
        fallback={
          <div class="flex-1 flex items-center justify-center text-gray-500 italic text-xs">
            {t('common').no_data}
          </div>
        }
      >
        {/* Barra Segmentada */}
        <div class="w-full h-3 flex rounded-full overflow-hidden bg-gray-200 dark:bg-gray-700 mb-8">
          <For each={stats()}>
            {(item) => (
              <div 
                style={{ 
                  width: `${item.percent}%`, 
                  "background-color": item.color 
                }}
                class="h-full border-r border-[#0d1117]/20 last:border-0 transition-all duration-700 ease-out"
                title={`${item.name.toUpperCase()}: ${item.count} commits`}
              />
            )}
          </For>
        </div>

        {/* Legenda em Grid */}
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 overflow-y-auto pr-2">
          <For each={stats()}>
            {(item) => (
              <div class="flex items-center justify-between group">
                <div class="flex items-center gap-2">
                  <span 
                    class="w-3.5 h-3.5 rounded-full shadow-sm" 
                    style={{ "background-color": item.color }} 
                  />
                  <span class={`font-bold transition-colors capitalize text-gray-700 dark:text-gray-300 group-hover:text-blue-500`}>
                    {item.name}
                  </span>
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-gray-900 dark:text-white font-mono">
                    {item.count}
                  </span>
                  <span class="text-gray-400 font-medium min-w-[30px] text-right">
                    {item.percent.toFixed(0)}%
                  </span>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* MODAL DE FILTRO DE COMMITS */}
      <Dialog 
        open={isModalOpen()} 
        title={t('dashboard').filter_commit_type}
        icon="fa-solid fa-filter"
        iconColor="text-orange-600 dark:text-orange-300"
        onClose={() => setIsModalOpen(false)}
        width="380px"
      >
        <div class="space-y-4">
          <p class="text-[11px] text-gray-400">
            {t('dashboard').commit_types_repo}:
          </p>
          <div class="flex flex-wrap gap-2">
            <For each={detectedTypes()}>
              {(type) => (
                <button
                  onClick={() => toggleType(type)}
                  class={`px-3 py-1 text-[10px] font-bold rounded-full border transition-all flex items-center gap-2 ${
                    !hiddenTypes().includes(type)
                      ? "bg-blue-500/10 border-blue-500 text-blue-500"
                      : "bg-gray-800 border-gray-700 text-gray-500 opacity-50"
                  }`}
                >
                  <div 
                    class="w-2 h-2 rounded-full" 
                    style={{ "background-color": tagBaseColors[type] || tagBaseColors.other }} 
                  />
                  {type.toUpperCase()}
                </button>
              )}
            </For>
          </div>
          <div class="pt-4 border-t border-gray-700 flex justify-end">
             <button onClick={() => setIsModalOpen(false)} class="px-4 py-2 bg-blue-600 text-white rounded text-xs font-bold">
               {t('dashboard').apply_filter}
             </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
};

export default CommitTypeDistribution;