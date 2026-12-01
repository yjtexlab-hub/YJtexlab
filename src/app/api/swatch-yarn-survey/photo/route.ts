import { type NextRequest } from "next/server";
import { authenticate, isRevokedSurveySession, scheduleHash } from "../core.mjs";
import { readYarnGroups } from "../catalog";
import { swatchPhotoResponse } from "../../swatches/design/photos";

export const dynamic = "force-dynamic";
const blank = (status: number) => new Response(null, {
  status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
});

export async function GET(request: NextRequest) {
  const grant = authenticate(process.env.SWATCH_YARN_SURVEY_PUBLIC_KEY, request.headers.get("authorization"));
  if (!grant) return blank(401);
  if (isRevokedSurveySession(grant,process.env.SWATCH_YARN_SURVEY_REVOKED_SESSION_IDS)) return blank(410);
  if (process.env.SWATCH_YARN_SURVEY_ENABLED !== "true") return blank(503);
  const sku = request.nextUrl.searchParams.get("sku") ?? "";
  if (!/^[TS]\d{1,3}$/.test(sku)) return blank(404);
  try {
    const groups = await readYarnGroups();
    if (!authenticate(process.env.SWATCH_YARN_SURVEY_PUBLIC_KEY, request.headers.get("authorization"), undefined, scheduleHash(groups))) return blank(401);
    if (!groups.some(group => group.codes.includes(sku))) return blank(404);
    const photo = await swatchPhotoResponse(sku);
    photo.headers.set("Cache-Control", "private, no-store");
    photo.headers.set("X-Robots-Tag", "noindex, nofollow");
    return photo;
  } catch { return blank(503); }
}
