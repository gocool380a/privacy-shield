/** Differences between running as a hosted web app and as a Chrome extension side panel. */
export interface Host {
  kind: 'web' | 'extension';
  loadVault(): Promise<Record<string, string>>;
  saveVault(v: Record<string, string>): Promise<void>;
  /** Extension only: read the user's current selection in the active tab. */
  getPageSelection?(): Promise<string>;
  /** Extension only: put text into the focused field of the active tab. */
  insertIntoPage?(text: string): Promise<boolean>;
  /** Extension only: text sent from the context menu. */
  onIncomingText?(cb: (text: string) => void): void;
}

/** Web: the vault lives only in memory and disappears when the tab closes. */
export function webHost(): Host {
  let vault: Record<string, string> = {};
  return {
    kind: 'web',
    async loadVault() {
      return vault;
    },
    async saveVault(v) {
      vault = v;
    },
  };
}
