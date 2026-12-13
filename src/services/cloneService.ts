import { githubService } from "./github";
import { azureService } from "./azure";
import { cloneRepository } from "./gitService";

/**
 * Clona um repositório usando o token do provedor conectado (GitHub/Azure).
 * O token vai como header de autenticação pelo backend, nunca dentro da URL.
 * Usado pela tela inicial e pelo perfil do GitHub.
 */
export async function cloneWithProviderAuth(url: string, targetPath: string): Promise<void> {
  const cleanUrl = url.trim();
  let token: string | null = null;
  let provider: string | undefined;

  if (cleanUrl.includes("github.com")) {
    token = await githubService.getToken();
    provider = "github";
  } else if (cleanUrl.includes("dev.azure.com") || cleanUrl.includes("visualstudio.com")) {
    token = await azureService.getToken();
    provider = "azure";
  }

  // Repositório vazio (sem commits) também é um clone válido.
  await cloneRepository(cleanUrl, targetPath, token?.trim() || undefined, provider);
}
