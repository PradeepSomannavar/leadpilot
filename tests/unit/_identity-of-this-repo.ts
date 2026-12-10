
export const THIS_REPO_NAMESPACE = "ghcr.io/melgarafael";

export function ownerOf(namespace: string): string {
  const parts = namespace.split("/");
  if (parts.length !== 2 || !parts[1]) {
    throw new Error(`namespace precisa ter a forma <registry>/<dono>; recebido: ${namespace}`);
  }
  return parts[1];
}


export const THIS_REPO_OWNER = ownerOf(THIS_REPO_NAMESPACE);

export function trustedRunnerOwner(): string | null {
  if (process.env.GITHUB_ACTIONS !== "true") return null;
  const owner = process.env.GITHUB_REPOSITORY_OWNER?.trim();
  if (!owner) {


    throw new Error(
      "GITHUB_ACTIONS=true sem GITHUB_REPOSITORY_OWNER: sumiu a âncora externa do runner",
    );
  }
  return owner;
}

export function internalForkRun(): boolean {
  const owner = trustedRunnerOwner();
  if (owner === null) return false;
  return owner.toLowerCase() !== THIS_REPO_OWNER.toLowerCase();
}
