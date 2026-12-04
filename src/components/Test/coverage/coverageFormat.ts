/** Faixas de cor da cobertura (como no VS Code): ≥ 80% verde, ≥ 50% amarelo, abaixo vermelho. */
export const coverageTone = (pct: number | null) => {
  if (pct === null) {
    return { text: "text-gray-400", bar: "bg-gray-300 dark:bg-gray-600", soft: "bg-gray-500/10" };
  }
  if (pct >= 80) {
    return { text: "text-green-600 dark:text-green-400", bar: "bg-green-500", soft: "bg-green-500/10" };
  }
  if (pct >= 50) {
    return { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", soft: "bg-amber-500/10" };
  }
  return { text: "text-red-600 dark:text-red-400", bar: "bg-red-500", soft: "bg-red-500/10" };
};

export const formatPercent = (pct: number | null) => {
  if (pct === null) return "—";
  if (pct === 100) return "100%";
  // Nunca mostra 100% para algo que não está totalmente coberto (nem 0% para algo que tem um pouco).
  const value = Math.floor(pct * 10) / 10;
  if (value === 0 && pct > 0) return "<0.1%";
  return `${value.toFixed(1)}%`;
};

const LOCALE_TAG: Record<string, string> = { pt: "pt-BR", en: "en-US", it: "it-IT", jp: "ja-JP" };

/** "há 5 minutos", "há 2 horas", "ontem"... no idioma do app. */
export const formatAgo = (ms: number, locale?: string) => {
  if (!ms) return "";
  const diff = Date.now() - ms;
  const rtf = new Intl.RelativeTimeFormat(LOCALE_TAG[locale || ""] ?? locale, { numeric: "auto" });
  const minutes = Math.round(diff / 60000);
  if (Math.abs(minutes) < 60) return rtf.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(-hours, "hour");
  return rtf.format(-Math.round(hours / 24), "day");
};

/** Agrupa linhas consecutivas: [3,4,5,9] -> "3–5, 9". */
export const formatRanges = (lines: number[]) => {
  const out: string[] = [];
  let start: number | null = null;
  let prev: number | null = null;
  for (const line of [...lines].sort((a, b) => a - b)) {
    if (start === null) {
      start = prev = line;
    } else if (line === prev! + 1) {
      prev = line;
    } else {
      out.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = prev = line;
    }
  }
  if (start !== null) out.push(start === prev ? `${start}` : `${start}–${prev}`);
  return out;
};

/** Faixas de linhas como pares [início, fim], para os chips clicáveis. */
export const lineRanges = (lines: number[]): [number, number][] => {
  const sorted = [...lines].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const line of sorted) {
    const last = out[out.length - 1];
    if (last && line === last[1] + 1) last[1] = line;
    else out.push([line, line]);
  }
  return out;
};
