import { Match, Switch } from "solid-js";
import bashIcon from "../../assets/bash.png";

/** Ícone do tipo de shell ("powershell" | "cmd" | "bash" | "shell"). */
export default function ShellIcon(props: { icon: string; class?: string }) {
  return (
    <Switch fallback={<i class={`fa-solid fa-terminal text-emerald-400 ${props.class ?? ""}`} />}>
      <Match when={props.icon === "bash"}>
        <img src={bashIcon} class={`h-4 w-4 object-contain ${props.class ?? ""}`} />
      </Match>
      <Match when={props.icon === "powershell"}>
        <i class={`fa-solid fa-terminal text-sky-400 ${props.class ?? ""}`} />
      </Match>
      <Match when={props.icon === "cmd"}>
        <i class={`fa-solid fa-angle-right text-gray-400 ${props.class ?? ""}`} />
      </Match>
    </Switch>
  );
}
