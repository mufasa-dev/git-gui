import { getCurrentWindow } from "@tauri-apps/api/window";
import logo from "../../assets/leaf_icon.png";
import { createSignal, Show, onMount, onCleanup } from "solid-js";
import { useApp } from "../../context/AppContext";
import { LanguageSelector } from "./LanguageSelector";
import { authService } from "../../services/authService";
import { openPalette, shortcutLabel } from "../../services/commandPalette";
import Dialog from "./Dialog";
import ProfileModal from "../Config/ProfileModal";

export default function Titlebar() {
  const [dark, setDark] = createSignal(localStorage.getItem("theme") == "dark");
  const [showAccountMenu, setShowAccountMenu] = createSignal(false);
  const [showProfileModal, setShowProfileModal] = createSignal(false);
  const [isMaximized, setIsMaximized] = createSignal(false);
  const { t, token } = useApp();

  // 🔧 Menu de conta (Minha conta / Configurações / Sair) desabilitado
  // temporariamente. Para reativar, troque este valor para `true`.
  const SHOW_ACCOUNT_MENU = false;

  const appWindow = getCurrentWindow();

  const handleLogout = () => {
    authService.logout();
    window.location.reload(); 
  };

  const toggleDark = () => {
    const newDark = !dark();
    setDark(newDark);
    const theme = newDark ? "dark" : "light";
    document.documentElement.classList.toggle("dark", newDark);
    localStorage.setItem("theme", theme);
    window.dispatchEvent(new CustomEvent("theme-changed", { detail: { theme } }));
  };

  // Fechar o menu ao clicar fora
  let menuRef: HTMLDivElement | undefined;
  const clickOutside = (e: any) => {
    if (menuRef && !menuRef.contains(e.target)) setShowAccountMenu(false);
  };
  onCleanup(() => document.removeEventListener("click", clickOutside));

  onMount(async () => {
    document.addEventListener("click", clickOutside);
    // 1. Verifica o estado inicial ao abrir
    const maximized = await appWindow.isMaximized();
    setIsMaximized(maximized);

    // 2. Escuta mudanças de redimensionamento/maximização
    const unlisten = await appWindow.onResized(async () => {
      const maximized = await appWindow.isMaximized();
      setIsMaximized(maximized);
    });

    onCleanup(() => unlisten());
  });

  return (
    <div 
      data-tauri-drag-region 
      class="flex justify-between items-center bg-white dark:bg-gray-800 dark:text-white h-8 select-none border-b dark:border-gray-900 relative"
    >
      <div class="flex items-center h-full">
        <img src={logo} class="px-2 h-5" />
        <span class="text-xs font-semibold opacity-70">
          <span class="text-gray-900 dark:text-white">Dev</span>
          <span class="bg-clip-text text-transparent bg-gradient-to-br from-blue-600 to-blue-400 dark:from-blue-400 dark:to-cyan-300 ml-2">Brook</span>
        </span>
      </div>
      
      <div class="flex h-full items-center">
        <LanguageSelector />
        <button
          type="button"
          class="inline-flex justify-center items-center w-10 h-full hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors"
          title={`${t("palette").title} (${shortcutLabel("K")})`}
          aria-label={t("palette").title}
          onClick={() => openPalette()}
        >
          <i class="fa-solid fa-magnifying-glass text-xs"></i>
        </button>
        {/* Botão de Conta / Dropdown (Minha conta / Configurações / Sair) */}
        <Show when={SHOW_ACCOUNT_MENU && token()}>
          <div class="relative h-full" ref={menuRef}>
            <button
              onClick={() => setShowAccountMenu(!showAccountMenu())}
              class="px-3 h-full hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors flex items-center gap-2 text-xs"
            >
              <i class="fa-solid fa-circle-user text-sm"></i>
            </button>

            <Show when={showAccountMenu()}>
              <div class="absolute right-0 mt-0 w-48 bg-white dark:bg-gray-800 border dark:border-gray-700 shadow-lg rounded-b-md py-1 z-50">
                <div class="px-4 py-2 border-b dark:border-gray-700 text-[10px] uppercase tracking-wider opacity-50 font-bold">
                  {t("auth").my_account}
                </div>
                <button 
                  class="w-full text-left px-4 py-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
                  onClick={() => setShowProfileModal(true)}
                >
                  <i class="fa-solid fa-gear opacity-70"></i> {t("common").settings}
                </button>
                <button 
                  onClick={handleLogout}
                  class="w-full text-left px-4 py-2 text-sm hover:bg-red-50 dark:hover:bg-red-900/20 text-red-600 dark:text-red-400 flex items-center gap-2"
                >
                  <i class="fa-solid fa-right-from-bracket"></i> {t("auth").logout}
                </button>
              </div>
            </Show>
          </div>
        </Show>

        <div class="h-4 w-[1px] bg-gray-400 dark:bg-gray-600 mx-1"></div>

        {/* Botões de Controle Existentes */}
        <button
          class="inline-flex justify-center items-center w-10 h-full hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors"
          onClick={toggleDark}
        >
          <i class={dark() ? 'fa-regular fa-sun' : 'fa fa-moon'}/>
        </button>
        
        <button 
          onClick={() => appWindow.minimize()}
          class="inline-flex justify-center items-center w-10 h-full hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors"
        >
          <i class="fa-solid fa-window-minimize text-[10px]"></i>
        </button>
        
        <button 
          onClick={() => appWindow.toggleMaximize()}
          class="inline-flex justify-center items-center w-10 h-full hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors"
        >
          <i class={`fa-regular ${isMaximized() ? 'fa-window-restore' : 'fa-window-maximize'} text-[10px]`}></i>
        </button>

        <button 
          onClick={() => appWindow.close()}
          class="inline-flex justify-center items-center w-12 h-full hover:bg-red-600 hover:text-white transition-colors"
        >
          <i class="fa fa-times"></i>
        </button>
      </div>
      <Show when={showProfileModal()}>
        <Dialog
          open={showProfileModal()}
          onClose={() => setShowProfileModal(false)}
          title={t('auth').user_profile}
          icon="fa-solid fa-user"
          iconColor="text-indigo-600 dark:text-indigo-300"
          width="400px"
        >
          <ProfileModal />
        </Dialog>
      </Show>
    </div>
  );
}