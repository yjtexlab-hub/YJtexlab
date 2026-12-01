import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import { join } from "node:path";
import { approvedMedia, hasApprovedMediaForSku, hasOriginalSwatchVideoForSku, validApprovedSku } from "./media";
import { hasSwatchReverse } from "./reverse-textures";
import type { Pattern } from "@/app/swatches/catalog";

const localLayout = process.env.SWATCHES_LAYOUT_FILE;
const directory = process.env.SWATCHES_PHOTO_DIRECTORY || (localLayout ? `${localLayout}.photos` : undefined);

export const photoStorageAvailable = Boolean(directory);
export const uploadedPhotoBounds = { width: 1800, height: 2400, fit: "inside", withoutEnlargement: true } as const;
export const uploadedThumbnailBounds = { ...uploadedPhotoBounds, width: 768 } as const;

function photoName(sku: string) {
  return `${createHash("sha256").update(sku).digest("hex")}.webp`;
}

// The inode is unchanged by the atomic rename and distinguishes two replacements
// even on a filesystem with coarse modification times.
function photoVersion(info: Stats) {
  return `${info.mtimeMs}-${info.ino}`;
}

export function swatchPhotoUrl(sku: string, admin: boolean, version: number | string) {
  const route = admin ? "/api/swatches/design/photo" : "/api/swatches/photo";
  return `${route}?sku=${encodeURIComponent(sku)}&v=${version}`;
}

export function uploadedPhotoUrls(sku: string, admin: boolean, version: string) {
  const image = swatchPhotoUrl(sku, admin, version);
  return { image, listThumb: image + "&size=list", listThumbWidth: uploadedThumbnailBounds.width };
}

export async function withSwatchPhotos(patterns: Pattern[], admin: boolean): Promise<Pattern[]> {
  const folder = directory;
  const names = folder ? await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  }) : [];
  const versions = new Map(await Promise.all(names.filter((name) => /^[a-f0-9]{64}\.webp$/.test(name))
    .map(async (name) => [name, photoVersion(await stat(join(folder!, name)))] as const)));
  return patterns.map((pattern) => ({ ...pattern, variants: pattern.variants.map((variant) => {
    const version = versions.get(photoName(variant.sku));
    const valid = validApprovedSku(variant.sku);
    const approved = valid && hasApprovedMediaForSku(variant.sku);
    const video = !admin && valid && hasOriginalSwatchVideoForSku(variant.sku);
    const reverse = !admin && hasSwatchReverse(variant.sku);
    if (!version && !approved && !video && !reverse) return { ...variant, image: null };
    return {
      ...variant,
      ...(version ? uploadedPhotoUrls(variant.sku, admin, version) :
        { image: approved ? swatchPhotoUrl(variant.sku, admin, 1) : null }),
      video: video ? `/api/swatches/video?sku=${encodeURIComponent(variant.sku)}` : null,
      reverse: reverse ? `/api/swatches/reverse?sku=${encodeURIComponent(variant.sku)}` : null,
    };
  }) }));
}

async function cacheThumbnail(target: string, version: string, bytes: Buffer) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    // Store the source revision with its bytes in one atomic, bounded cache entry per SKU.
    await writeFile(temporary, Buffer.concat([Buffer.from(version + "\n"), bytes]), { flag: "wx", mode: 0o600 });
    await rename(temporary, target + ".list");
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function writeSwatchPhoto(sku: string, photo: Buffer, thumbnail: Buffer) {
  if (!directory) throw new Error("Swatch photo storage unavailable");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const target = join(directory, photoName(sku));
  const temporary = join(directory, `${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, photo, { flag: "wx", mode: 0o600 });
    const version = photoVersion(await stat(temporary));
    await cacheThumbnail(target, version, thumbnail);
    await rename(temporary, target);
    return version;
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function swatchPhotoResponse(sku: string | null, listVersion?: string | null) {
  const list = listVersion !== undefined;
  if (!sku || sku.length > 100 || (list && !listVersion)) return new Response(null, { status: 404 });
  if (!directory) return list ? new Response(null, { status: 404 }) : approvedMedia("png", sku, null);
  const target = join(directory, photoName(sku));
  try {
    const file = await open(target, "r");
    let image: Buffer;
    try {
      if (!list) {
        image = await file.readFile();
      } else {
        const version = photoVersion(await file.stat());
        if (listVersion !== version) return new Response(null, { status: 404 });
        const cached = await readFile(target + ".list").catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        const prefix = Buffer.from(version + "\n");
        if (cached?.subarray(0, prefix.length).equals(prefix)) {
          image = cached.subarray(prefix.length);
        } else {
          // Legacy uploads and concurrent replacements can leave a missing/stale derivative.
          // Read through the same open handle used to identify the version.
          const { default: sharp } = await import("sharp");
          image = await sharp(await file.readFile()).resize(uploadedThumbnailBounds)
            .webp({ quality: 82 }).toBuffer();
          await cacheThumbnail(target, version, image).catch(() => undefined);
        }
      }
    } finally {
      await file.close();
    }
    return new Response(new Uint8Array(image), { headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(image.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return list ? new Response(null, { status: 404 }) : approvedMedia("png", sku, null);
    return new Response(null, { status: 503 });
  }
}
