export function gridCount(size: number) {
  return Math.max(1, Math.floor(size * 7 / 1024));
}

export function gridSquare(x: number, y: number, size: number) {
  if (![x,y,size].every(Number.isFinite) || size <= 0 || x < 0 || y < 0 || x > size || y > size) return null;
  const count = gridCount(size);
  let column = Math.min(count - 1, Math.floor(x / size * count)) + 1;
  const row = Math.min(count - 1, Math.floor((size - y) / size * count));
  let letters = '';
  while (column > 0) {
    column--;
    letters = String.fromCharCode(65 + column % 26) + letters;
    column = Math.floor(column / 26);
  }
  return letters + row;
}
