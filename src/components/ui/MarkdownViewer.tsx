import { createMemo, createEffect, onCleanup } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { azureService } from "../../services/azure";
import { renderMarkdown, type MarkdownRepoContext } from "../../utils/markdown";

export default function MarkdownViewer(props: {
  content: string | undefined;
  class?: string;
  /** Repositório do GitHub de origem, para resolver imagens e links relativos. */
  repo?: MarkdownRepoContext;
  /**
   * Pasta (no repositório local) de onde vem o Markdown. Com ela, imagens e
   * links relativos passam a ser resolvidos pelo app em vez de pelo GitHub.
   */
  localBase?: string;
  /** Carrega uma imagem do repositório local (caminho a partir da raiz). */
  loadLocalImage?: (path: string) => Promise<string>;
  /** Link relativo para outro arquivo/pasta do repositório local. */
  onLocalLink?: (path: string) => void;
}) {
  const cleanHtml = createMemo(() =>
    renderMarkdown(
      props.content || "",
      props.repo,
      props.localBase !== undefined ? { baseDir: props.localBase } : undefined,
    ),
  );

  // Links abrem no navegador do sistema (nunca dentro do app). Âncoras (#)
  // continuam rolando a página normalmente.
  const handleClick = (event: MouseEvent) => {
    const anchor = (event.target as HTMLElement | null)?.closest("a");
    if (!anchor) return;

    const localPath = anchor.getAttribute("data-local-href");
    if (localPath !== null) {
      event.preventDefault();
      props.onLocalLink?.(localPath);
      return;
    }

    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#")) return;
    event.preventDefault();
    void invoke("open_browser", { url: href }).catch((error) => {
      console.error("Não foi possível abrir o link:", href, error);
    });
  };

  const loadLocalImages = (container: HTMLElement) => {
    const loader = props.loadLocalImage;
    if (!loader) return;
    container.querySelectorAll<HTMLImageElement>("img[data-local-src]").forEach((img) => {
      const path = img.getAttribute("data-local-src");
      if (!path) return;
      loader(path)
        .then((src) => {
          if (img.isConnected) img.src = src;
        })
        .catch(() => img.remove());
    });
  };

  // Imagens anexadas no Azure DevOps exigem autenticação.
  const loadAuthenticatedImages = async (container: HTMLElement) => {
    const images = container.querySelectorAll('img[src*="dev.azure.com"]');
    if (images.length === 0) return;

    const token = await azureService.getToken();
    if (!token) return;

    for (const img of images) {
      const originalSrc = img.getAttribute('src');
      if (!originalSrc) continue;

      try {
        const response = await fetch(originalSrc, {
          headers: {
            'Authorization': `Basic ${btoa(`:${token.trim()}`)}`,
          },
        });
        if (!response.ok) throw new Error('Falha ao carregar imagem');

        const blob = await response.blob();
        const objectURL = URL.createObjectURL(blob);
        img.setAttribute('src', objectURL);
        (img as HTMLImageElement).dataset.originalSrc = originalSrc;
      } catch (error) {
        console.error('Erro ao carregar imagem autenticada:', originalSrc, error);
      }
    }
  };

  let containerRef: HTMLElement | undefined;

  createEffect(() => {
    if (cleanHtml() && containerRef) {
      queueMicrotask(() => {
        loadLocalImages(containerRef!);
        loadAuthenticatedImages(containerRef!);
      });
    }
  });

  onCleanup(() => {
    if (containerRef) {
      const blobs = containerRef.querySelectorAll('img[data-original-src]');
      blobs.forEach(img => {
        const src = img.getAttribute('src');
        if (src && src.startsWith('blob:')) {
          URL.revokeObjectURL(src);
        }
      });
    }
  });

  return (
    <article
      ref={containerRef}
      onClick={handleClick}
      class={`markdown-body prose dark:prose-invert max-w-none ${props.class || ""}`}
      innerHTML={cleanHtml()}
    />
  );
}
