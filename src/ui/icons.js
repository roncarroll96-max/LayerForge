// Small line icons (16 × 16) for the properties panel. They take their color from the button
// (stroke: currentColor, set in styles.css under .icon-btn svg).
const PATHS = {
  link: '<path d="M6.6 9.4 9.4 6.6"/><path d="M7.4 4.6 8.8 3.2a2.6 2.6 0 0 1 3.7 3.7l-1.4 1.4"/><path d="M8.6 11.4 7.2 12.8a2.6 2.6 0 0 1-3.7-3.7l1.4-1.4"/>',
  rotate: '<path d="M12.9 8.5A5 5 0 1 1 11.4 4.4"/><path d="M12.5 1.8v3h-3"/>',
  flipH: '<path d="M8 1.5v13" stroke-dasharray="1.4 1.6"/><path d="M5.8 4 2 12h3.8z"/><path d="M10.2 4 14 12h-3.8z"/>',
  flipV: '<path d="M1.5 8h13" stroke-dasharray="1.4 1.6"/><path d="M4 5.8 12 2v3.8z"/><path d="M4 10.2 12 14v-3.8z"/>',
  alignLeft: '<path d="M2 1.5v13"/><rect x="4" y="3.5" width="9" height="3" rx=".5"/><rect x="4" y="9.5" width="5.5" height="3" rx=".5"/>',
  alignHCenter: '<path d="M8 1.5v13"/><rect x="3" y="3.5" width="10" height="3" rx=".5"/><rect x="5" y="9.5" width="6" height="3" rx=".5"/>',
  alignRight: '<path d="M14 1.5v13"/><rect x="3" y="3.5" width="9" height="3" rx=".5"/><rect x="6.5" y="9.5" width="5.5" height="3" rx=".5"/>',
  alignTop: '<path d="M1.5 2h13"/><rect x="3.5" y="4" width="3" height="9" rx=".5"/><rect x="9.5" y="4" width="3" height="5.5" rx=".5"/>',
  alignVCenter: '<path d="M1.5 8h13"/><rect x="3.5" y="3" width="3" height="10" rx=".5"/><rect x="9.5" y="5" width="3" height="6" rx=".5"/>',
  alignBottom: '<path d="M1.5 14h13"/><rect x="3.5" y="3" width="3" height="9" rx=".5"/><rect x="9.5" y="6.5" width="3" height="5.5" rx=".5"/>',
  alignCenters: '<path d="M8 1.5v13M1.5 8h13" stroke-dasharray="1.4 1.6"/><rect x="3" y="3" width="10" height="10" rx=".5"/><rect x="5.5" y="5.5" width="5" height="5" rx=".5"/>',
  centerPlate: '<rect x="1.5" y="1.5" width="13" height="13" rx="1.5" stroke-dasharray="1.4 1.6"/><rect x="5.5" y="5.5" width="5" height="5" rx=".5"/><path d="M8 2.5v1.5M8 12v1.5M2.5 8H4M12 8h1.5"/>',
  more: '<circle cx="3.5" cy="8" r=".9" fill="currentColor"/><circle cx="8" cy="8" r=".9" fill="currentColor"/><circle cx="12.5" cy="8" r=".9" fill="currentColor"/>',
  chevron: '<path d="M4.5 6.5 8 10l3.5-3.5"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}
