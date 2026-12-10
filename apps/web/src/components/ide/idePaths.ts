export function pathBaseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

export function pathDirectory(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index <= 0 ? "" : path.slice(0, index);
}

const normalize = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");

/**
 * Git names files from the repository root; the IDE names them from its folder, which can sit
 * below that root. Null for a file outside the folder.
 */
export function repoPathToWorkspacePath(
  repoPath: string,
  repoRoot: string | undefined,
  cwd: string,
): string | null {
  if (repoRoot === undefined) return repoPath;
  const root = normalize(repoRoot);
  const folder = normalize(cwd);
  if (folder === root) return repoPath;
  if (!folder.startsWith(`${root}/`)) return repoPath;
  const prefix = `${folder.slice(root.length + 1)}/`;
  return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : null;
}

export const shortRef = (ref: string) => (/^[0-9a-f]{40,64}$/.test(ref) ? ref.slice(0, 7) : ref);
