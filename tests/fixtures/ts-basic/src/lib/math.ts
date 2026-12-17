/** Adds two numbers. */
export function add(a: number, b: number): number {
  return a + b;
}

export const double = (n: number): number => add(n, n);

function internalHelper() {
  return double(2);
}

export default function square(n: number) {
  return n * n;
}
