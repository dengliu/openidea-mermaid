/** Minimal localization passthrough matching OpenIDEA's `tx(...)` / ``tx`...` `` call signatures. */
export function tx(text: string): string;
export function tx(strings: TemplateStringsArray, ...values: unknown[]): string;
export function tx(first: string | TemplateStringsArray, ...values: unknown[]): string {
  if (typeof first === "string") return first;
  let out = first[0] ?? "";
  for (let i = 0; i < values.length; i++) {
    out += String(values[i] ?? "") + (first[i + 1] ?? "");
  }
  return out;
}
