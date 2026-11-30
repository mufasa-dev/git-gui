import { For } from "solid-js";
import Dialog from "../ui/Dialog";
import ShellIcon from "./ShellIcon";
import { ShellInfo } from "../../services/terminalService";
import { useApp } from "../../context/AppContext";

type Props = {
  open: boolean;
  shells: ShellInfo[];
  onPick: (shell: ShellInfo) => void;
  onClose: () => void;
};

export default function ShellPickerDialog(props: Props) {
  const { t } = useApp();

  return (
    <Dialog
      open={props.open}
      title={t("terminal").choose_shell}
      icon="fa-solid fa-terminal"
      width="380px"
      bodyClass="p-3"
      closeOnClickOutside
      onClose={props.onClose}
    >
      <div class="flex flex-col gap-1">
        <For each={props.shells}>
          {shell => (
            <button
              class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
              onClick={() => props.onPick(shell)}
            >
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gray-100 dark:bg-gray-900">
                <ShellIcon icon={shell.icon} />
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-medium text-gray-800 dark:text-white">{shell.name}</span>
                <span class="block truncate text-xs text-gray-500 dark:text-gray-400" title={shell.path}>{shell.path}</span>
              </span>
            </button>
          )}
        </For>
      </div>
    </Dialog>
  );
}
