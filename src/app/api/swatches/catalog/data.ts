import { isHeldSwatchSku, publicSwatchPatterns } from "../visibility-hold";
import { readCatalog } from "../sheets";
import { readSwatchesLayout } from "../design/store";
import { withSwatchPhotos } from "../design/photos";
import { listThumbnailUrl } from "../design/drive-list-thumbnails";
import { customerPatterns } from "../price-visibility";

export function readCatalogData() {
  return Promise.all([readCatalog(), readSwatchesLayout().catch(() => undefined)]);
}

export async function projectCatalog([catalog, layout]: Awaited<ReturnType<typeof readCatalogData>>, canViewPrices: boolean) {
  const visible = publicSwatchPatterns(catalog.patterns);
  const patterns = await withSwatchPhotos(visible, false).catch(() => visible);
  const withThumbnails = patterns.map(pattern => ({
    ...pattern,
    variants: pattern.variants.map(variant => ({
      ...variant,
      listThumb: variant.listThumb ?? listThumbnailUrl(variant.sku, variant.image),
    })),
  }));
  const publicLayout = layout && {
    ...layout,
    covers: Object.fromEntries(Object.entries(layout.covers).filter(([, sku]) => !isHeldSwatchSku(sku))),
  };
  return { updatedAt: catalog.updatedAt, canViewPrices, layout: publicLayout, patterns: customerPatterns(withThumbnails, canViewPrices) };
}
