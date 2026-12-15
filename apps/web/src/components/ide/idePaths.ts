import type { ThreadGitRepository } from "@t3tools/client-runtime/state/thread-repositories";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

export interface IdeGitFolder {
  readonly name: string;
  readonly cwd: string;
  readonly prefix: string;
}

export function ideGitFolders(
  cwd: string,
  repositories: readonly ThreadGitRepository[],
): IdeGitFolder[] {
  return repositories.flatMap(({ name, cwd: folder }) => {
    const path = workspaceRelativeFilePath(folder, cwd);
    return path === null || path === "." ? [] : [{ name, cwd: folder, prefix: `${path}/` }];
  });
}

/** Tabs keep workspace paths even when Git runs in a nested repository. */
export function ideGitFile(cwd: string, folders: readonly IdeGitFolder[], path: string) {
  let owner: IdeGitFolder | undefined;
  for (const folder of folders) {
    if (path.startsWith(folder.prefix) && folder.prefix.length > (owner?.prefix.length ?? 0)) {
      owner = folder;
    }
  }
  return owner ? { cwd: owner.cwd, path: path.slice(owner.prefix.length) } : { cwd, path };
}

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

export function shortRef(ref: string): string {
  if (/^[0-9a-f]{40,64}$/.test(ref)) return ref.slice(0, 7);
  const time = /^HEAD@\{(\d{10})\}$/.exec(ref)?.[1];
  return time
    ? new Date(Number(time) * 1000).toLocaleDateString()
    : ref.replace(/^refs\/heads\//, "");
}
