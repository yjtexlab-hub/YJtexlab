import { isHeldSwatchSku } from "../visibility-hold";
import type { NextRequest } from "next/server";
import { approvedMedia } from "../design/media";
import { json } from "../session";
import { hasActiveSession } from "../active-session";

export async function GET(request: NextRequest) {
  try {
    if (!await hasActiveSession(request)) return json({ error: "고객 코드를 입력해 주세요." }, 401);
  } catch {
    return json({ error: "지금은 고객 코드를 확인할 수 없습니다." }, 503);
  }
  const sku = request.nextUrl.searchParams.get("sku");
  if (isHeldSwatchSku(sku)) return json({}, 404);
  return approvedMedia("mp4", sku, request.headers.get("range"), {
    signal: request.signal, ifRange: request.headers.get("if-range"),
  });
}
