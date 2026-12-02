import { isHeldSwatchSku } from "../visibility-hold";
import type { NextRequest } from "next/server";
import { hasActiveSession } from "../active-session";
import { driveListThumbnail, thumbnailFailure } from "../design/drive-list-thumbnails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    if (!await hasActiveSession(request)) return thumbnailFailure(401);
  } catch { return thumbnailFailure(503); }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return thumbnailFailure(403);
  const sku = request.nextUrl.searchParams.get("sku");
  return isHeldSwatchSku(sku) ? thumbnailFailure(404) : driveListThumbnail(sku);
}
