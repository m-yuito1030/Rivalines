/**
 * The signature of a build: `<version>+<short commit>` (docs/design/v3/K-app-shell.md 2.2).
 * Not a cryptographic signature: it only tells an open page that the files being served are now different.
 * Without a commit (a build made by hand), the build time in base 36 is used, so every rebuild still gets a new value.
 */
export function makeBuildId(version: string, commit: string | undefined, now = Date.now()): string {
  const c = commit?.trim();
  return `${version}+${c ? c.slice(0, 7) : 't' + Math.floor(now / 1000).toString(36)}`;
}

/** The content of build.json, the file the open page compares itself with */
export const buildJson = (build: string, version: string): string => JSON.stringify({ build, version });
