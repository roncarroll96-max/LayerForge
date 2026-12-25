// The Properties | Layers tabs at the top of the right-hand panel. Click a tab (or Ctrl+1 /
// Ctrl+2) to switch; the arrow keys move between the tabs when one has focus. The open tab is
// remembered in this browser (a view setting, not part of the project).
const KEY = 'layerforge.sideTab';

export function initPanelTabs(panel) {
  const tabs = [...panel.querySelectorAll('[data-panel-tab]')];
  const pages = [...panel.querySelectorAll('[data-panel-page]')];

  function show(name, focus = false) {
    if (!tabs.some((t) => t.dataset.panelTab === name)) name = tabs[0].dataset.panelTab;
    for (const t of tabs) {
      const on = t.dataset.panelTab === name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    for (const p of pages) {
      const open = p.dataset.panelPage === name;
      p.hidden = !open;
      if (open) p.dispatchEvent(new Event('tabshown')); // it may have skipped updates while hidden
    }
    localStorage.setItem(KEY, name);
  }

  for (const t of tabs) {
    t.addEventListener('click', () => show(t.dataset.panelTab));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const i = tabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1);
      show(tabs[(i + tabs.length) % tabs.length].dataset.panelTab, true);
    });
  }

  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    const i = Number(e.key) - 1;
    if (!(i >= 0 && i < tabs.length) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    show(tabs[i].dataset.panelTab);
  });

  show(localStorage.getItem(KEY) || 'props');
  return { show };
}
