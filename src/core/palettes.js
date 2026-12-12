// Built-in filament palettes. Colors are approximate screen matches chosen for LayerForge;
// users will be able to add their own named filaments (Milestone A, 0.2).
export const PALETTES = [
  {
    id: 'inland-pla',
    name: 'Inland PLA',
    colors: [
      { id: 'white', name: 'White', hex: '#f4f4f2' },
      { id: 'black', name: 'Black', hex: '#1b1b1d' },
      { id: 'gray', name: 'Gray', hex: '#8a8d91' },
      { id: 'silver', name: 'Silver', hex: '#c3c6ca' },
      { id: 'red', name: 'Red', hex: '#d32f2f' },
      { id: 'orange', name: 'Orange', hex: '#f57c1f' },
      { id: 'yellow', name: 'Yellow', hex: '#f5d327' },
      { id: 'green', name: 'Green', hex: '#2e9d4f' },
      { id: 'blue', name: 'Blue', hex: '#2756c5' },
      { id: 'light-blue', name: 'Light Blue', hex: '#6fb6e8' },
      { id: 'purple', name: 'Purple', hex: '#6e3fa3' },
      { id: 'pink', name: 'Pink', hex: '#ef8fb7' },
      { id: 'brown', name: 'Brown', hex: '#7a4e2d' },
      { id: 'gold', name: 'Gold', hex: '#c9a44a' },
    ],
  },
  {
    id: 'inland-petg',
    name: 'Inland PETG',
    colors: [
      { id: 'petg-white', name: 'White', hex: '#efefec' },
      { id: 'petg-black', name: 'Black', hex: '#202022' },
      { id: 'petg-red', name: 'Red', hex: '#c62828' },
      { id: 'petg-blue', name: 'Blue', hex: '#2f63c9' },
      { id: 'petg-clear', name: 'Transparent', hex: '#cfe3ea' },
    ],
  },
];

export function findColor(id) {
  for (const p of PALETTES) {
    const c = p.colors.find((c) => c.id === id);
    if (c) return c;
  }
  return null;
}
