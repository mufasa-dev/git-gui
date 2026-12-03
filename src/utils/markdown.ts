import { marked } from "marked";
import DOMPurify from "dompurify";

/**
 * Repositório de onde vem o Markdown. Usado para resolver caminhos relativos
 * (ex.: `![](./banner.png)` ou `[docs](docs/README.md)`) como o GitHub faz.
 */
export type MarkdownRepoContext = {
  owner: string;
  repo: string;
  ref?: string;
};

// Tags que nunca fazem sentido dentro de um README/descrição de PR e que
// poderiam ser usadas para enganar o usuário (formulários falsos, iframes) ou
// para cobrir a interface do app com CSS.
const FORBIDDEN_TAGS = [
  "style", "script", "iframe", "frame", "frameset", "object", "embed", "form",
  "input", "button", "textarea", "select", "option", "link", "meta", "base", "svg", "math",
];
const FORBIDDEN_ATTRS = ["style", "class", "id", "target", "srcset"];

const SAFE_LINK_PROTOCOLS = ["http:", "https:", "mailto:"];
const SAFE_IMAGE_PROTOCOLS = ["https:", "data:", "blob:"];

let currentRepo: MarkdownRepoContext | undefined;

function isRelative(url: string) {
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//") && !url.startsWith("#");
}

function cleanPath(path: string) {
  return path.replace(/^\.?\//, "");
}

function resolveImage(src: string): string | null {
  if (isRelative(src)) {
    if (!currentRepo) return null;
    const { owner, repo, ref = "HEAD" } = currentRepo;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${cleanPath(src)}`;
  }
  try {
    const url = new URL(src.startsWith("//") ? `https:${src}` : src);
    if (url.protocol === "http:") url.protocol = "https:";
    return SAFE_IMAGE_PROTOCOLS.includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function resolveLink(href: string): string | null {
  if (href.startsWith("#")) return href;
  if (isRelative(href)) {
    if (!currentRepo) return null;
    const { owner, repo, ref = "HEAD" } = currentRepo;
    return `https://github.com/${owner}/${repo}/blob/${ref}/${cleanPath(href)}`;
  }
  try {
    const url = new URL(href);
    return SAFE_LINK_PROTOCOLS.includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    const href = node.getAttribute("href");
    const resolved = href ? resolveLink(href) : null;
    if (resolved) {
      node.setAttribute("href", resolved);
      node.setAttribute("rel", "noopener noreferrer");
    } else {
      node.removeAttribute("href");
    }
  }

  if (node.tagName === "IMG") {
    const src = node.getAttribute("src");
    const resolved = src ? resolveImage(src) : null;
    if (resolved) {
      node.setAttribute("src", resolved);
      node.setAttribute("loading", "lazy");
      node.setAttribute("decoding", "async");
      // Não envia a URL do app/README como "Referer" para o servidor da imagem.
      node.setAttribute("referrerpolicy", "no-referrer");
    } else {
      node.remove();
    }
  }
});

/**
 * Converte Markdown (incluindo HTML embutido, como num README do GitHub) em
 * HTML seguro para `innerHTML`: sem scripts, handlers `on*`, iframes,
 * formulários ou CSS inline; links só http/https/mailto; imagens só https.
 */
export function renderMarkdown(markdown: string, repo?: MarkdownRepoContext): string {
  const rawHtml = marked.parse(markdown ?? "", { gfm: true, breaks: true, async: false }) as string;

  currentRepo = repo;
  try {
    return DOMPurify.sanitize(rawHtml, {
      FORBID_TAGS: FORBIDDEN_TAGS,
      FORBID_ATTR: FORBIDDEN_ATTRS,
      ALLOW_DATA_ATTR: false,
    });
  } finally {
    currentRepo = undefined;
  }
}

