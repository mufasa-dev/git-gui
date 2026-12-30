import { getProviderFromUrl } from "../utils/gitProvider";
import { azureService } from "./azure";
import { githubService } from "./github";
import { getRemoteUrl } from "./gitService";

/** Provedor e token para comandos de rede no remoto do repositório. */
export async function remoteAuth(repoPath: string) {
  const remoteUrl = await getRemoteUrl(repoPath);
  const provider = remoteUrl ? getProviderFromUrl(remoteUrl) : "unknown";
  const token = provider === "azure"
    ? await azureService.getToken() || ""
    : provider === "github"
      ? await githubService.getToken() || ""
      : "";
  return { remoteUrl, provider, token };
}
