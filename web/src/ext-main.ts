import './app/styles.css';
import type { Host } from './app/host';
import { mountApp } from './app/ui';

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id;
}

/**
 * The vault lives in chrome.storage.session: in memory only, never written to
 * disk, never synced, and wiped when the browser closes.
 */
const extensionHost: Host = {
  kind: 'extension',
  async loadVault() {
    const { vault } = await chrome.storage.session.get('vault');
    return (vault as Record<string, string>) ?? {};
  },
  async saveVault(v) {
    await chrome.storage.session.set({ vault: v });
  },
  async getPageSelection() {
    const id = await activeTabId();
    if (id === undefined) return '';
    try {
      const res = await chrome.tabs.sendMessage(id, { type: 'ps:getSelection' });
      return res?.text ?? '';
    } catch {
      return '';
    }
  },
  async insertIntoPage(text) {
    const id = await activeTabId();
    if (id === undefined) return false;
    try {
      const res = await chrome.tabs.sendMessage(id, { type: 'ps:insert', text });
      return !!res?.ok;
    } catch {
      return false;
    }
  },
  onIncomingText(cb) {
    const take = async () => {
      const { pendingText } = (await chrome.storage.session.get('pendingText')) as { pendingText?: { text: string } };
      if (pendingText?.text) {
        await chrome.storage.session.remove('pendingText');
        cb(pendingText.text);
      }
    };
    take();
    chrome.storage.session.onChanged.addListener((changes) => {
      if (changes.pendingText?.newValue) take();
    });
  },
};

mountApp(document.getElementById('app')!, extensionHost);
