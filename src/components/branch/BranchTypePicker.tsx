import { For } from "solid-js";

export type BranchType = "branch" | "feature" | "hotfix" | "release";

type Option = {
  value: BranchType;
  label: string;
  icon: string;
  /** Cor do ícone (sempre visível). */
  iconClass: string;
  /** Borda/fundo/anel quando selecionado. */
  selectedClass: string;
  /** Borda no hover quando não selecionado. */
  hoverClass: string;
};

// As classes ficam escritas por extenso para o Tailwind encontrá-las no build.
export const BRANCH_TYPE_OPTIONS: Option[] = [
  {
    value: "branch",
    label: "Branch",
    icon: "fa-solid fa-code-branch",
    iconClass: "text-blue-500 dark:text-blue-400",
    selectedClass: "border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-500/25 dark:bg-blue-950/40 dark:text-blue-300",
    hoverClass: "hover:border-blue-300 dark:hover:border-blue-700",
  },
  {
    value: "feature",
    label: "Feature",
    icon: "fa-solid fa-lightbulb",
    iconClass: "text-amber-400",
    selectedClass: "border-amber-400 bg-amber-50 text-amber-700 ring-2 ring-amber-400/30 dark:bg-amber-950/30 dark:text-amber-300",
    hoverClass: "hover:border-amber-300 dark:hover:border-amber-700",
  },
  {
    value: "hotfix",
    label: "Hotfix",
    icon: "fa-solid fa-bug",
    iconClass: "text-red-500 dark:text-red-400",
    selectedClass: "border-red-500 bg-red-50 text-red-700 ring-2 ring-red-500/25 dark:bg-red-950/30 dark:text-red-300",
    hoverClass: "hover:border-red-300 dark:hover:border-red-700",
  },
  {
    value: "release",
    label: "Release",
    icon: "fa-solid fa-rocket",
    iconClass: "text-green-500 dark:text-green-400",
    selectedClass: "border-green-500 bg-green-50 text-green-700 ring-2 ring-green-500/25 dark:bg-green-950/30 dark:text-green-300",
    hoverClass: "hover:border-green-300 dark:hover:border-green-700",
  },
];

/** Classe de texto da cor do tipo (para prévias do nome, por exemplo). */
export const branchTypeTextClass = (type: string) =>
  BRANCH_TYPE_OPTIONS.find((o) => o.value === type)?.iconClass ?? BRANCH_TYPE_OPTIONS[0].iconClass;

/** Nome final da branch, como o backend monta (feature/, hotfix/, release/). */
export const fullBranchName = (type: string, name: string) => (type === "branch" ? name : `${type}/${name}`);

type Props = {
  value: string;
  onChange: (value: BranchType) => void;
  disabled?: boolean;
};

export default function BranchTypePicker(props: Props) {
  return (
    <div class="grid grid-cols-4 gap-2" role="radiogroup">
      <For each={BRANCH_TYPE_OPTIONS}>
        {(option) => {
          const selected = () => props.value === option.value;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={selected()}
              class={`flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                selected()
                  ? option.selectedClass
                  : `border-gray-200 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300 ${option.hoverClass}`
              }`}
              onClick={() => props.onChange(option.value)}
              disabled={props.disabled}
            >
              <i class={`${option.icon} text-sm ${option.iconClass}`}></i>
              {option.label}
            </button>
          );
        }}
      </For>
    </div>
  );
}
