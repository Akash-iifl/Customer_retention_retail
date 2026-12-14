export const fmt = (n) => Number(n).toLocaleString('en-IN');
export const pctOf = (val, base) =>
  base > 0 ? `${((val / base) * 100).toFixed(1)}%` : '0.0%';
export const pctOf2 = (val, base) =>
  base > 0 ? `${((val / base) * 100).toFixed(2)}%` : '0.00%';
