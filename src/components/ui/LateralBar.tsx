import { Repo } from "../../models/Repo.model";
import Button from "./Button";
import branchIcon from "../../assets/commit_silver.png";
import fileIcon from "../../assets/file_silver.png";
import dashboardIcon from "../../assets/dashboard_silver.png";
import testIcon from "../../assets/test_silver.png";
import prIcon from "../../assets/pr_silver.png";
import rocketIcon from "../../assets/rocket_silver.png";
import profileIcon from "../../assets/profile_silver.png";
import terminalIcon from "../../assets/terminal_silver.png";
// import aiIcon from "../../assets/ask_silver.png"; // usado apenas pelo botão de IA, desabilitado temporariamente
import Tooltip from "./Tooltip";
import { createEffect, Show } from "solid-js";
import { useApp } from "../../context/AppContext";
import { activeRunPath, repoDisplayName } from "../Test/testSessionStore";

export default function LateralBar(props: {
  repos: Repo[];
  active: string | null;
  isLogged: boolean;
  /** Quantidade de terminais integrados abertos no projeto ativo. */
  terminalCount: number;
  onChangeActive: (id: string) => void;
}) {
  const { t } = useApp();

  createEffect(() => {
    if (["pull-requests", "pipeline"].includes(props.active || "") && !props.isLogged) {
      props.onChangeActive("profile");
    }
  });

  return (
    <div class="flex flex-col shrink-0 mt-2 mb-2" style={{"width": "56px", "min-width": "56px"}}>
      {/* 🔧 Tela de IA desabilitada temporariamente. Para reativar, descomente o bloco abaixo
          (e o <Match> de 'ai' + o import de AIPage em RepositoryPage.tsx).
      <Tooltip text="IA" class="mb-2">
        <Button class={`left-btn w-full ${props.active === "ai" ? "selected" : ""}`} onClick={() => props.onChangeActive("ai")}>
          <img src={aiIcon} class="h-10" />
        </Button>
      </Tooltip>
      */}
      <Tooltip text={t('commits').commits} class="mb-2">
        <Button class={`left-btn w-full ${props.active === "commits" ? "selected" : ""}`} onClick={() => props.onChangeActive("commits")}>
          <img src={branchIcon} class="h-10" />
        </Button>
      </Tooltip>
      <Tooltip text={t('file').files} class="mb-2">
        <Button class={`left-btn w-full ${props.active === "files" ? "selected" : ""}`} onClick={() => props.onChangeActive("files")}>
          <img src={fileIcon} class="h-10" />
        </Button>
      </Tooltip>
      <Tooltip text={activeRunPath() ? `${t('test').tests} · ${t('test').running_tests} (${repoDisplayName(activeRunPath())})` : t('test').tests} class="mb-2">
        <div class="relative w-full">
          <Button class={`left-btn w-full ${props.active === "test" ? "selected" : ""}`} onClick={() => props.onChangeActive("test")}>
            <img src={testIcon} class="h-10" />
          </Button>
          {/* Indicador de testes rodando em segundo plano */}
          <Show when={activeRunPath()}>
            <span class="pointer-events-none absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-blue-500 text-white shadow-[0_0_8px_rgba(59,130,246,0.8)]">
              <i class="fa-solid fa-circle-notch animate-spin text-[8px]"></i>
            </span>
          </Show>
        </div>
      </Tooltip>
      <Show when={props.terminalCount > 0}>
        <Tooltip text={ t('terminal').no_terminals_hint} class="mb-2">
          <div class="relative w-full">
            <Button
              class={`left-btn w-full ${props.active === "terminal" ? "selected" : ""} ${props.terminalCount === 0 ? "pointer-events-none opacity-40" : ""}`}
              disabled={props.terminalCount === 0}
              onClick={() => props.onChangeActive("terminal")}
            >
              <img src={terminalIcon} class="h-10" />
            </Button>
            <Show when={props.terminalCount > 0}>
              <span class="pointer-events-none absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-white shadow-[0_0_8px_rgba(16,185,129,0.7)]">
                {props.terminalCount}
              </span>
            </Show>
          </div>
        </Tooltip>
      </Show>
      <Tooltip text={t('dashboard').dashboard} class="mb-2">
        <Button class={`left-btn w-full ${props.active === "dashboard" ? "selected" : ""}`} onClick={() => props.onChangeActive("dashboard")}>
          <img src={dashboardIcon} class="h-10" />
        </Button>
      </Tooltip>
      <Show when={props.isLogged}>
        <Tooltip text={t('pr').pull_requests} class="mb-2">
          <Button class={`left-btn w-full ${props.active === "pull-requests" ? "selected" : ""}`} onClick={() => props.onChangeActive("pull-requests")}>
            <img src={prIcon} class="h-10" />
          </Button>
        </Tooltip>
        <Tooltip text="Pipeline" class="mb-2">
          <Button class={`left-btn w-full ${props.active === "pipeline" ? "selected" : ""}`} onClick={() => props.onChangeActive("pipeline")}>
            <img src={rocketIcon} class="h-10" />
          </Button>
        </Tooltip>
        {/*<Tooltip text="Board" class="mb-2">
          <Button class={`left-btn w-full ${props.active === "table" ? "selected" : ""}`} onClick={() => props.onChangeActive("table")}>
            <img src={tableIcon} class="h-10" />
          </Button>
        </Tooltip>*/}
      </Show>
      <Tooltip text={t('auth').user_profile} class="mb-2 mt-auto">
        <Button class={`left-btn w-full ${props.active === "profile" ? "selected" : ""}`} onClick={() => props.onChangeActive("profile")}>
          <img src={profileIcon} class="h-10" />
        </Button>
      </Tooltip>
      {/*<Tooltip text="Configurações" class={"mb-2"}>
        <Button class={`left-btn w-full ${props.active === "config" ? "selected" : ""}`} onClick={() => props.onChangeActive("config")}>
          <img src={configIcon} class="h-10" />
        </Button>
      </Tooltip>*/}
    </div> 
  );
}
