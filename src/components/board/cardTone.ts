export type CardToneKey = "done" | "active" | "removed" | "new";

/** Classifica o estado (GitHub ou Azure) em um tom visual. */
export function cardTone(state?: string): CardToneKey {
  const s = (state || "").toLowerCase();
  if (["done", "closed", "completed", "resolved", "concluído", "concluido", "fechado"].includes(s)) return "done";
  if (["removed", "cut", "rejected", "removido"].includes(s)) return "removed";
  if (["active", "doing", "in progress", "committed", "open", "em andamento", "ativo"].includes(s)) return "active";
  return "new";
}

export const CARD_TONES: Record<CardToneKey, { bar: string; pill: string; dot: string }> = {
  done: {
    bar: "from-emerald-500 to-teal-400",
    pill: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-500/30",
    dot: "bg-emerald-500",
  },
  active: {
    bar: "from-blue-500 to-indigo-400",
    pill: "bg-blue-50 text-blue-700 ring-blue-600/20 dark:bg-blue-500/10 dark:text-blue-400 dark:ring-blue-500/30",
    dot: "bg-blue-500 animate-pulse",
  },
  removed: {
    bar: "from-rose-500 to-red-400",
    pill: "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/10 dark:text-rose-400 dark:ring-rose-500/30",
    dot: "bg-rose-500",
  },
  new: {
    bar: "from-gray-400 to-gray-300 dark:from-gray-500 dark:to-gray-600",
    pill: "bg-gray-100 text-gray-700 ring-gray-500/20 dark:bg-gray-700/60 dark:text-gray-300 dark:ring-gray-500/30",
    dot: "bg-gray-400",
  },
};
