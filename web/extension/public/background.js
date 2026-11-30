// Privacy Shield service worker: context menu + side panel wiring. No AI or user text is processed here.

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({
    id: 'ps-shield-selection',
    title: 'Shield this text before using AI',
    contexts: ['selection', 'editable'],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'ps-shield-selection' || !tab?.id) return;
  // sidePanel.open must be called synchronously inside the user gesture.
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  const text = info.selectionText || '';
  if (text) {
    chrome.storage.session.set({ pendingText: { text, at: Date.now() } });
  }
});
