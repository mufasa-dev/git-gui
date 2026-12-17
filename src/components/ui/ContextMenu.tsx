import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";

export type ContextMenuItem = {
  label: string;
  hr?: boolean;
  icon?: string;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  /** Itens de um submenu (abre ao passar o mouse). Com submenu, `action` não é usado. */
  children?: ContextMenuItem[];
  action?: () => void;
};

type ContextMenuProps = {
  name: string;
  items: ContextMenuItem[];
  position: { x: number; y: number };
  onClose: () => void;
};

const VIEWPORT_MARGIN = 8;

/** Lista de itens: usada pelo menu principal e pelo submenu. */
function MenuItems(props: {
  items: ContextMenuItem[];
  openSub: number | null;
  onHover: (index: number, element: HTMLElement) => void;
  onToggleSub: (index: number, element: HTMLElement) => void;
  onPick: (item: ContextMenuItem) => void;
}) {
  return (
    <For each={props.items}>
      {(item, index) => (
        <li>
          <button
            class="flex w-full items-center whitespace-nowrap text-left px-4 py-2 hover:bg-gray-100 dark:hover:bg-gray-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
            classList={{
              "text-red-600 dark:text-red-400": item.danger,
              "bg-gray-100 dark:bg-gray-600": !!item.children && props.openSub === index(),
            }}
            disabled={item.disabled}
            aria-haspopup={item.children ? "menu" : undefined}
            aria-expanded={item.children ? props.openSub === index() : undefined}
            onMouseEnter={(e) => props.onHover(index(), e.currentTarget)}
            onClick={(e) => {
              if (item.disabled) return;
              if (item.children) props.onToggleSub(index(), e.currentTarget);
              else props.onPick(item);
            }}
          >
            <Show when={item.icon}>
              <i class={`${item.icon} mr-2.5 w-4 shrink-0 text-center text-[13px] opacity-75`}></i>
            </Show>
            {item.label}
            <Show when={item.shortcut && !item.children}>
              <span class="ml-auto pl-6 text-[11px] tracking-wide text-gray-400 dark:text-gray-400">{item.shortcut}</span>
            </Show>
            <Show when={item.children}>
              <i class="fa-solid fa-chevron-right ml-auto pl-6 text-[10px] opacity-60"></i>
            </Show>
          </button>
          {item.hr && <hr class="my-1 border-gray-300 dark:border-gray-600" />}
        </li>
      )}
    </For>
  );
}

export default function ContextMenu(props: ContextMenuProps) {
  let menu: HTMLDivElement | undefined;
  let submenu: HTMLDivElement | undefined;
  const [coords, setCoords] = createSignal<{ x: number; y: number; maxHeight: number } | null>(null);
  /** Submenu aberto: índice do item e a posição dele na tela. */
  const [sub, setSub] = createSignal<{ index: number; anchor: DOMRect } | null>(null);
  const [subCoords, setSubCoords] = createSignal<{ x: number; y: number } | null>(null);

  const place = () => {
    if (!menu) return;
    const { x, y } = props.position;
    const width = menu.offsetWidth;
    const height = menu.scrollHeight;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxHeight = viewportHeight - VIEWPORT_MARGIN * 2;

    let left = x;
    if (left + width > viewportWidth - VIEWPORT_MARGIN) {
      left = x - width >= VIEWPORT_MARGIN ? x - width : viewportWidth - width - VIEWPORT_MARGIN;
    }

    let top = y;
    const visibleHeight = Math.min(height, maxHeight);
    if (top + visibleHeight > viewportHeight - VIEWPORT_MARGIN) {
      top = y - visibleHeight >= VIEWPORT_MARGIN ? y - visibleHeight : viewportHeight - visibleHeight - VIEWPORT_MARGIN;
    }

    setCoords({
      x: Math.max(VIEWPORT_MARGIN, left),
      y: Math.max(VIEWPORT_MARGIN, top),
      maxHeight,
    });
  };

  /** Submenu ao lado do item; se não couber à direita, abre à esquerda. */
  const placeSub = () => {
    const open = sub();
    if (!open || !submenu) return;
    const width = submenu.offsetWidth;
    const height = submenu.offsetHeight;
    let x = open.anchor.right - 2;
    if (x + width > window.innerWidth - VIEWPORT_MARGIN) x = open.anchor.left - width + 2;
    let y = open.anchor.top - 4;
    if (y + height > window.innerHeight - VIEWPORT_MARGIN) y = window.innerHeight - height - VIEWPORT_MARGIN;
    setSubCoords({ x: Math.max(VIEWPORT_MARGIN, x), y: Math.max(VIEWPORT_MARGIN, y) });
  };

  const openSub = (index: number, element: HTMLElement) => {
    if (sub()?.index === index) return;
    setSubCoords(null);
    setSub({ index, anchor: element.getBoundingClientRect() });
    requestAnimationFrame(placeSub);
  };

  createEffect(on(() => [props.position.x, props.position.y, props.items.length], () => {
    setSub(null);
    setCoords(null);
    requestAnimationFrame(place);
  }));

  const pick = (item: ContextMenuItem) => {
    if (item.disabled) return;
    item.action?.();
    props.onClose();
  };

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (sub()) setSub(null);
        else props.onClose();
      }
    };
    // Fecha ao clicar (ou abrir outro menu) fora do menu e do submenu.
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (menu?.contains(target) || submenu?.contains(target))) return;
      props.onClose();
    };
    const onResize = () => props.onClose();
    const onBlur = () => props.onClose();
    // Começa a ouvir no próximo ciclo, para ignorar o próprio clique que abriu o menu.
    const timer = window.setTimeout(() => window.addEventListener("pointerdown", onPointerDown, true), 0);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);
    onCleanup(() => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
    });
  });

  return (
    <Portal>
      <div
        ref={menu}
        class="fixed z-[90] min-w-[180px] overflow-y-auto rounded border border-gray-300 bg-white text-gray-800 shadow-lg custom-scrollbar dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
        style={{
          top: `${coords()?.y ?? props.position.y}px`,
          left: `${coords()?.x ?? props.position.x}px`,
          "max-height": coords() ? `${coords()!.maxHeight}px` : undefined,
          visibility: coords() ? "visible" : "hidden",
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <ul class="text-sm">
          <Show when={props.name}>
            <li class="px-4 py-1 text-gray-500 dark:text-gray-400 text-xs font-semibold border-b border-gray-300 dark:border-gray-600">
              {props.name}
            </li>
          </Show>
          <MenuItems
            items={props.items}
            openSub={sub()?.index ?? null}
            onHover={(index, element) => {
              const item = props.items[index];
              if (item?.children && !item.disabled) openSub(index, element);
              else setSub(null);
            }}
            onToggleSub={(index, element) => (sub()?.index === index ? setSub(null) : openSub(index, element))}
            onPick={pick}
          />
        </ul>
      </div>

      <Show when={sub() ? props.items[sub()!.index]?.children : undefined} keyed>
        {(children) => (
          <div
            ref={submenu}
            role="menu"
            class="fixed z-[91] min-w-[180px] rounded border border-gray-300 bg-white text-gray-800 shadow-lg dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            style={{
              top: `${subCoords()?.y ?? sub()?.anchor.top ?? 0}px`,
              left: `${subCoords()?.x ?? sub()?.anchor.right ?? 0}px`,
              visibility: subCoords() ? "visible" : "hidden",
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <ul class="text-sm py-1">
              <MenuItems items={children} openSub={null} onHover={() => {}} onToggleSub={() => {}} onPick={pick} />
            </ul>
          </div>
        )}
      </Show>
    </Portal>
  );
}
