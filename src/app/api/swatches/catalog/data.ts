import { readCatalog } from "../sheets";
import { readSwatchesLayout } from "../design/store";
import { withSwatchPhotos } from "../design/photos";
import { listThumbnailUrl } from "../design/drive-list-thumbnails";
import { customerPatterns } from "../price-visibility";

export function readCatalogData() {
  return Promise.all([readCatalog(), readSwatchesLayout().catch(() => undefined)]);
}

export async function projectCatalog([catalog, layout]: Awaited<ReturnType<typeof readCatalogData>>, canViewPrices: boolean) {
  const patterns = await withSwatchPhotos(catalog.patterns, false).catch(() => catalog.patterns);
  const withThumbnails = patterns.map(pattern => ({
    ...pattern,
    variants: pattern.variants.map(variant => ({
      ...variant,
      listThumb: variant.listThumb ?? listThumbnailUrl(variant.sku, variant.image),
    })),
  }));
  return { updatedAt: catalog.updatedAt, canViewPrices, layout, patterns: customerPatterns(withThumbnails, canViewPrices) };
}
