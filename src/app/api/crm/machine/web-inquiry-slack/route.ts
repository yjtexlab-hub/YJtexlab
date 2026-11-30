import { reconcileWebInquirySlack } from "@/lib/web-inquiry-slack";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { code, status } = await reconcileWebInquirySlack(request);
  return Response.json({ status }, { status: code, headers: { "Cache-Control": "no-store" } });
}
