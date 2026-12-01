import type { NextRequest } from "next/server";
import sharp from "sharp";
import { json, sameOrigin } from "../../session";
import { catalogHasSku } from "../../sheets";
import { hasDesignSession } from "../auth";
import { photoStorageAvailable, swatchPhotoResponse, uploadedPhotoUrls, uploadedThumbnailWidth, writeSwatchPhoto } from "../photos";

const maxBytes = 20 * 1024 * 1024;
const formats = new Set(["jpeg", "png", "webp", "heif"]);

export async function GET(request: NextRequest) {
  if (!hasDesignSession(request)) return json({ error: "관리자 로그인이 필요합니다." }, 401);
  const params = request.nextUrl.searchParams;
  return swatchPhotoResponse(params.get("sku"), params.get("size") === "list" ? params.get("v") : undefined);
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: "접근할 수 없습니다." }, 403);
  if (!hasDesignSession(request)) return json({ error: "관리자 로그인이 필요합니다." }, 401);
  if (!photoStorageAvailable) return json({ error: "사진 저장소가 연결되지 않았습니다." }, 503);

  const sku = request.nextUrl.searchParams.get("sku");
  if (!sku || sku.length > 100) return json({ error: "색상 SKU를 선택해 주세요." }, 400);
  if (Number(request.headers.get("content-length")) > maxBytes + 4096) {
    return json({ error: "사진은 20MB 이하로 올려 주세요." }, 413);
  }

  // Remote SKU lookup and local image conversion are independent. A failed lookup
  // is handled even if an invalid file causes an early return.
  const exists = catalogHasSku(sku).catch(() => undefined);
  let photo: Buffer;
  let thumbnail: Buffer;
  try {
    const image = await request.arrayBuffer();
    if (!image.byteLength || image.byteLength > maxBytes) {
      return json({ error: "사진은 20MB 이하로 올려 주세요." }, 413);
    }
    const pipeline = sharp(Buffer.from(image), { limitInputPixels: 64_000_000 });
    const { format } = await pipeline.metadata();
    if (!format || !formats.has(format)) throw new Error("Unsupported image type");
    [photo, thumbnail] = await Promise.all([
      pipeline.clone().rotate().resize({ width: 1800, height: 2400, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 88 }).toBuffer(),
      pipeline.rotate().resize({ width: uploadedThumbnailWidth, withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer(),
    ]);
  } catch {
    return json({ error: "JPG, PNG, WebP 또는 AVIF 사진 파일을 올려 주세요." }, 415);
  }

  try {
    const known = await exists;
    if (known === undefined) throw new Error("SKU lookup unavailable");
    if (!known) {
      return json({ error: "목록에서 해당 색상 SKU를 찾을 수 없습니다." }, 404);
    }
    const version = await writeSwatchPhoto(sku, photo, thumbnail);
    return json(uploadedPhotoUrls(sku, true, version));
  } catch {
    return json({ error: "사진을 저장하지 못했습니다. 다시 시도해 주세요." }, 503);
  }
}
