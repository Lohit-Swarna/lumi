/**
 * Hairlines for item i of n in a grid that is one column on phones, two from `sm` and three from `lg`:
 * a line on the right between columns and a line under every row but the last.
 */
export function gridCell(i: number, n: number) {
  const c: string[] = [];
  c.push(i < n - 1 ? "border-b" : "border-b-0");
  c.push(i % 2 === 0 && i < n - 1 ? "sm:border-r" : "sm:border-r-0");
  c.push(i < n - (n % 2 || 2) ? "sm:border-b" : "sm:border-b-0");
  c.push(i % 3 !== 2 && i < n - 1 ? "lg:border-r" : "lg:border-r-0");
  c.push(i < n - (n % 3 || 3) ? "lg:border-b" : "lg:border-b-0");
  return c.join(" ");
}
