/** 束 K: the signature of the build (docs/design/v3/K-app-shell.md 2.8) */

/** Added to `init`. build: the server's signature (`<version>+<commit>`). Not used by the pages to decide a reload (they compare with build.json) */
export interface InitBuild {
  build?: string;
}
