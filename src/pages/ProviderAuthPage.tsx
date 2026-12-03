import { createResource, Show, createSignal, createMemo, onCleanup } from "solid-js";
import { open } from "@tauri-apps/plugin-shell";
import { GitProvider } from "../utils/gitProvider";
import { getRemoteUrl } from "../services/gitService"; 
import { githubService, type GithubDeviceCode } from "../services/github";
import { useRepoContext } from "../context/RepoContext";
import GithubProfileCard from "../components/Remote/GithubProfileCard";
import { azureService } from "../services/azure";
import AzureProfileCard from "../components/Remote/AzureProfileCard";
import PatHelpModal from "../components/auth/PatHelpModal";
import { useApp } from "../context/AppContext";

export default function ProviderAuthPage(props: { repoPath: string, provider: GitProvider }) {
  const { user } = useRepoContext();

  const isCurrentProviderAuthenticated = createMemo(() => {
      const data = user();
      if (!data) return false;
      
      if (props.provider === 'github') return !!data.github;
      if (props.provider === 'azure') return !!data.azure;
      return false;
    });

  return (
    <div class="h-full w-full bg-gray-100 dark:bg-gray-900 overflow-hidden flex flex-col">
      <Show when={!user.loading} fallback={
        <div class="flex h-full w-full items-center justify-center">
           <i class="fa-solid fa-circle-notch animate-spin text-blue-500 text-3xl"></i>
        </div>
      }>
        <div class="height-container">
          <Show 
            when={isCurrentProviderAuthenticated()} 
            fallback={
              <div class="flex h-full w-full items-center justify-center p-10">
                <div class="bg-white dark:bg-gray-800 p-10 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-xl max-w-md w-full text-center">
                  <div class="mb-6 flex justify-center">
                    <ProviderIcon type={props.provider} />
                  </div>
                  <LoginAction provider={props.provider} repoPath={props.repoPath} />
                </div>
              </div>
            }
          >
            <Show when={props.provider === 'github'}>
              <GithubProfileCard />
            </Show>
            <Show when={props.provider === 'azure'}>
              <AzureProfileCard /> 
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function ProviderIcon(props: { type: GitProvider }) {
  const icons = {
    github: "fa-brands fa-github text-white",
    gitlab: "fa-brands fa-gitlab text-orange-500",
    azure: "fa-solid fa-cloud text-blue-400",
    unknown: "fa-solid fa-link text-gray-400"
  };
  return (
    <div class="w-16 h-16 rounded-2xl flex items-center justify-center text-3xl bg-gray-900 shadow-inner">
      <i class={icons[props.type]}></i>
    </div>
  );
}

function LoginAction(props: { provider: GitProvider; repoPath?: string }) {
  const [isLogging, setIsLogging] = createSignal(false);
  const [patToken, setPatToken] = createSignal("");
  const [orgName, setOrgName] = createSignal(""); 
  const [authError, setAuthError] = createSignal<string | null>(null);
  const [showHelp, setShowHelp] = createSignal(false);
  const { t } = useApp();

  // Login do GitHub via Device Flow: mostramos o código que o usuário digita
  // em github.com/login/device enquanto o app aguarda a autorização.
  const [deviceCode, setDeviceCode] = createSignal<GithubDeviceCode | null>(null);
  const [codeCopied, setCodeCopied] = createSignal(false);
  let loginAbort: AbortController | undefined;

  const resetGithubLoginUi = () => {
    setDeviceCode(null);
    setCodeCopied(false);
  };

  const cancelGithubLogin = () => {
    loginAbort?.abort();
  };

  const copyDeviceCode = async () => {
    const code = deviceCode()?.userCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      // Sem acesso à área de transferência: o código continua visível na tela.
    }
  };

  const openVerificationPage = () => {
    const url = deviceCode()?.verificationUri;
    if (url) void open(url).catch(() => undefined);
  };

  onCleanup(() => loginAbort?.abort());

  const { refetchUser } = useRepoContext();
  const [remoteUrl] = createResource(() => props.repoPath ? getRemoteUrl(props.repoPath) : null);

  createMemo(() => {
    const url = remoteUrl();
    if (props.provider === 'azure' && url) {
      try {
        if (url.includes("dev.azure.com/")) {
          const parts = url.split("dev.azure.com/");
          if (parts[1]) setOrgName(parts[1].split("/")[0]);
        } else if (url.includes(".visualstudio.com")) {
          const parts = url.split(".visualstudio.com");
          const subDomain = parts[0].replace("https://", "").replace("http://", "").split("@").pop();
          if (subDomain) setOrgName(subDomain);
        }
      } catch (e) {
        console.warn("Não foi possível auto-detectar a organização pela URL remota:", e);
      }
    }
  });

  const handleLogin = async (e: Event) => {
    e.preventDefault();
    if (props.provider === 'azure' && (!patToken() || !orgName())) {
      setAuthError(t('provider').please_enter_org_pat);
      return;
    }

    setIsLogging(true);
    setAuthError(null);

    try {
      if (props.provider === 'github') {
        resetGithubLoginUi();
        loginAbort?.abort();
        loginAbort = new AbortController();
        await githubService.login({ onCode: setDeviceCode, signal: loginAbort.signal });
        refetchUser();
      } else if (props.provider === 'azure') {
        const response = await azureService.loginWithPAT(patToken().trim(), orgName().trim());

        if (response.success) {
          refetchUser();
        } else {
          setAuthError(t('provider').error_token);
        }
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      console.error(`Falha no login do ${props.provider}`, e);
      setAuthError(
        props.provider === 'github' && (e instanceof Error || typeof e === "string")
          ? String(e instanceof Error ? e.message : e)
          : t('provider').error_authentication
      );
    } finally {
      setIsLogging(false);
      if (props.provider === 'github') resetGithubLoginUi();
    }
  };

  return (
    <div class="flex flex-col gap-4">
      <h2 class="text-xl font-bold dark:text-white uppercase tracking-tight">{t('provider').connect_to} {props.provider}</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400">
        {t("provider").title_descri}
      </p>

      <Show when={props.provider === 'azure'} fallback={
        <>
          <button
            onClick={handleLogin}
            disabled={isLogging()}
            class="mt-4 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-all disabled:opacity-50 active:scale-95 shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2"
          >
            <Show when={isLogging()} fallback={<span>{t('provider').do_login}</span>}>
              <i class="fa-solid fa-circle-notch animate-spin text-sm"></i>
              <span>{t('provider').waiting_authentication}</span>
            </Show>
          </button>

          <Show when={isLogging() && deviceCode()}>
            {(code) => (
              <div class="mt-3 flex flex-col items-center gap-3 border-t border-gray-200 dark:border-gray-700 pt-4 text-center">
                <p class="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  {t('provider').github_device_instructions}
                </p>
                <div class="flex items-center gap-2">
                  <span class="font-mono text-2xl font-bold tracking-[0.3em] text-gray-900 dark:text-white select-all">
                    {code().userCode}
                  </span>
                  <button
                    type="button"
                    onClick={copyDeviceCode}
                    title={t('provider').copy_code}
                    class="w-8 h-8 rounded-lg text-gray-400 hover:text-blue-500 hover:bg-blue-500/10 transition-colors"
                  >
                    <i class={codeCopied() ? "fa-solid fa-check text-green-500" : "fa-regular fa-copy"}></i>
                  </button>
                </div>
                <div class="flex gap-2">
                  <button
                    type="button"
                    onClick={openVerificationPage}
                    class="px-4 py-2 rounded-lg border border-blue-500 text-blue-500 hover:bg-blue-500/10 text-sm font-semibold transition-all"
                  >
                    <i class="fa-brands fa-github mr-1"></i> {t('provider').open_github}
                  </button>
                  <button
                    type="button"
                    onClick={cancelGithubLogin}
                    class="px-4 py-2 rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-sm transition-all"
                  >
                    {t('provider').cancel_login}
                  </button>
                </div>
                <span class="text-[11px] text-gray-400 font-mono">{code().verificationUri}</span>
              </div>
            )}
          </Show>

          <Show when={authError()}>
            <span class="text-xs font-medium text-red-500 flex items-center gap-1">
              <i class="fa-solid fa-triangle-exclamation"></i> {authError()}
            </span>
          </Show>
        </>
      }>
        <form onSubmit={handleLogin} class="mt-2 text-left flex flex-col gap-3">
          
          {/* Campo: Organização */}
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-semibold text-gray-400 uppercase tracking-wider">{t('provider').organization}</label>
            <input 
              type="text" 
              placeholder="Ex: devbrook"
              value={orgName()}
              onInput={(e) => setOrgName(e.currentTarget.value)}
              disabled={isLogging()}
              class="w-full px-4 py-2.5 rounded-xl border bg-gray-50 dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition-all font-sans"
            />
          </div>

          {/* Campo: PAT com o botão de Ajuda integrado */}
          <div class="flex flex-col gap-1.5">
            <div class="flex justify-between items-center">
              <label class="text-xs font-semibold text-gray-400 uppercase tracking-wider">{t('provider').personal_access_token}</label>
              <button 
                type="button"
                onClick={() => setShowHelp(true)}
                class="text-xs font-medium text-blue-500 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1 transition-colors outline-none"
              >
                <i class="fa-solid fa-circle-question"></i>
                <span>{t('provider').how_generate}</span>
              </button>
            </div>
            <input 
              type="password" 
              placeholder={t('provider').paste_token_azure_here}
              value={patToken()}
              onInput={(e) => setPatToken(e.currentTarget.value)}
              disabled={isLogging()}
              class="w-full px-4 py-2.5 rounded-xl border bg-gray-50 dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition-all font-mono"
            />
          </div>

          <p class="text-xs text-gray-400 leading-relaxed">
            {t('provider').token_needs_to} <span class="text-blue-400 font-medium">Code (Read & Write)</span> e de <span class="text-blue-400 font-medium">Project and Team (Read)</span>.
          </p>

          <Show when={authError()}>
            <span class="text-xs font-medium text-red-500 flex items-center gap-1">
              <i class="fa-solid fa-triangle-exclamation"></i> {authError()}
            </span>
          </Show>

          <button 
            type="submit"
            disabled={isLogging() || !patToken() || !orgName()}
            class="mt-2 w-full px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-all disabled:opacity-50 active:scale-95 shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2"
          >
            <Show when={isLogging()} fallback={<span>{t('provider').connect_with_token}</span>}>
              <i class="fa-solid fa-circle-notch animate-spin text-sm"></i>
              <span>{t('provider').validateting}</span>
            </Show>
          </button>
        </form>
      </Show>

      <PatHelpModal isOpen={showHelp()} onClose={() => setShowHelp(false)} />
    </div>
  );
}