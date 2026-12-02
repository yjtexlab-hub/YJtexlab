import type { Pattern } from "@/app/swatches/catalog";

// User-requested temporary hold: the stock manifest identifies these exact
// T1 through T22 SKUs as 58-inch fabric. Leave the sheet and its assets intact.
// Keep the SKU list explicit at the media boundary, where width isn't provided.
const heldSkus = new Set(Array.from({ length: 22 }, (_, index) => `T${index + 1}`));
const inches58 = /^58(?:\.0+)?\s*(?:["″”]|in(?:ch(?:es)?)?\.?|인치)?$/i;

export function isHeldSwatchSku(sku: string | null | undefined): boolean {
  return typeof sku === "string" && heldSkus.has(sku.trim().toUpperCase());
}

export function isHeldSwatchRow(sku: string, width: string): boolean {
  return isHeldSwatchSku(sku) && inches58.test(width.trim());
}

export function publicSwatchPatterns(patterns: Pattern[]): Pattern[] {
  return patterns.flatMap(pattern => {
    const variants = pattern.variants.filter(({ sku, width }) => !isHeldSwatchRow(sku, width));
    return variants.length ? [{ ...pattern, variants }] : [];
  });
}
