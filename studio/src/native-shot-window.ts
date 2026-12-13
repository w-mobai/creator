/** The workbench keeps the main window's React state, even when rendered in its own OS window. */
export function openNativeShotWindow(onClose: () => void, onMinimize: () => void) {
  const name = `creator-shot-workbench-${crypto.randomUUID()}`;
  const child = window.open('about:blank', name, 'popup');
  if (!child) return null;

  const doc = child.document;
  doc.documentElement.lang = document.documentElement.lang;
  doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
  doc.documentElement.style.colorScheme = 'dark';
  doc.title = '拉片工作台';

  const base = doc.createElement('base');
  base.href = document.baseURI;
  doc.head.appendChild(base);
  for (const style of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    doc.head.appendChild(doc.importNode(style, true));
  }

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  let minimized = false;
  const offMinimize = window.studio.onShotWindowMinimized?.((windowName, isMinimized) => {
    if (windowName !== name) return;
    minimized = isMinimized;
    if (isMinimized) onMinimize();
  });

  // Consume the dismissal click before it reaches controls in the main window.
  const blockMainWindowPress = (event: MouseEvent) => {
    if (minimized || child.closed || event.button !== 0) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  const closeFromMainWindow = (event: MouseEvent) => {
    if (event.detail > 0 && blockMainWindowPress(event)) onClose();
  };
  document.addEventListener('pointerdown', blockMainWindowPress, true);
  document.addEventListener('click', closeFromMainWindow, true);
  child.addEventListener('pagehide', onClose, { once: true });
  return {
    host,
    dispose: () => {
      offMinimize?.();
      document.removeEventListener('pointerdown', blockMainWindowPress, true);
      document.removeEventListener('click', closeFromMainWindow, true);
      child.removeEventListener('pagehide', onClose);
      if (!child.closed) child.close();
    },
  };
}
