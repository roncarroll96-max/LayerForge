// A small right-click menu. items: [{ label, key, icon, title, disabled, run } | 'sep' | { heading }]
// (icon: a name from icons.js). It closes when an item is chosen, on Escape, on a click elsewhere,
// on scroll or on resize.
import { icon } from './icons.js';

let open = null;

export function closeContextMenu() {
  if (!open) return;
  open.remove();
  open = null;
  window.removeEventListener('pointerdown', onOutside, true);
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', closeContextMenu);
  window.removeEventListener('wheel', onWheel, true);
}

// Scrolling over a long menu scrolls it; scrolling anywhere else closes it.
function onWheel(e) { if (open && !open.contains(e.target)) closeContextMenu(); }

function onOutside(e) { if (open && !open.contains(e.target)) closeContextMenu(); }

function onKey(e) {
  if (!open) return;
  const buttons = [...open.querySelectorAll('button:not(:disabled)')];
  const i = buttons.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); e.stopPropagation();
    const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
    return;
  }
  // The shortcut letter of an item picks it.
  const hit = buttons.find((b) => b.dataset.key && b.dataset.key.toLowerCase() === e.key.toLowerCase());
  if (hit && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); hit.click(); }
}

export function showContextMenu(clientX, clientY, items) {
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.setAttribute('role', 'menu');
  for (const it of items) {
    if (it === 'sep') { menu.appendChild(Object.assign(document.createElement('hr'), { className: 'cm-sep' })); continue; }
    if (it.heading) { menu.appendChild(Object.assign(document.createElement('div'), { className: 'cm-heading', textContent: it.heading })); continue; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cm-item';
    b.setAttribute('role', 'menuitem');
    b.disabled = !!it.disabled;
    if (it.title) b.title = it.title;
    if (it.key) b.dataset.key = it.key;
    const k = document.createElement('span');
    k.className = 'cm-key';
    // An item with an icon shows it where the shortcut letter would go.
    if (it.icon) { k.classList.add('cm-icon'); k.innerHTML = icon(it.icon); } else k.textContent = it.key || '';
    const l = document.createElement('span');
    l.textContent = it.label;
    b.append(k, l);
    b.addEventListener('click', () => { closeContextMenu(); it.run(); });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  // Keep it on screen; a menu taller than the window scrolls (see .context-menu).
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(clientX, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(clientY, window.innerHeight - r.height - 4))}px`;
  open = menu;
  window.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', closeContextMenu);
  window.addEventListener('wheel', onWheel, true);
  return menu;
}

export const contextMenuOpen = () => !!open;
