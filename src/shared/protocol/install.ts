/** 束 K: the steps of "Add to Home Screen" (docs/design/v3/K-app-shell.md 3.1) */

/** Added to `init`. installGuide: this account has not been shown the steps yet (an account made after v3). Absent: do not show them */
export interface InitInstall {
  installGuide?: boolean;
}

/** Client -> server: the steps were closed, or the page is already open as an app. The server records it and stops sending `installGuide` */
export interface InstallGuideSeenMsg {
  type: 'installGuideSeen';
}
