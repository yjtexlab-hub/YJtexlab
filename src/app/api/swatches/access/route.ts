import { gzipSync } from "node:zlib";
import { NextResponse, type NextRequest } from "next/server";
import { customerWelcomeName } from "@/app/swatches/welcome-name";
import { customerCode } from "@/app/swatches/customer-code";
import { readCatalogData, projectCatalog } from "../catalog/data";
import { coverResponse, leadStream } from "../first-row/lead";
import { rowImages } from "../first-row/plan";
import { logAccess, readCompanies } from "../sheets";
import { cookieName, createFingerprintSession, createSession, equal, json, sameOrigin, sessionSeconds, visitKey } from "../session";
import { accessAttemptSource, createAccessAttemptLimiter, readAccessJson } from "./attempt-guard";

const consumeAttempt = createAccessAttemptLimiter();
const hostedByVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV || process.env.VERCEL_TARGET_ENV);
const frameLimit = 512 * 1024;

function packCatalog(catalog: Awaited<ReturnType<typeof projectCatalog>> | undefined) {
  if (!catalog) return;
  const snapshot = JSON.stringify(catalog);
  if (Buffer.byteLength(snapshot) > frameLimit) return;
  const catalogGzip = gzipSync(snapshot, { level: 1 }).toString("base64");
  if (catalogGzip.length + 32 <= frameLimit) return { catalogGzip };
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: "접근할 수 없습니다." }, 403);
  const wait = consumeAttempt(accessAttemptSource(request.headers, hostedByVercel));
  if (wait) {
    return json({ error: "입력 시도가 많습니다. 잠시 후 다시 시도해 주세요." }, 429, { "Retry-After": String(wait) });
  }
  const body = await readAccessJson(request);
  const code = customerCode(body?.code);
  if (!code) return json({ error: "메일로 받은 고객 코드를 확인해 주세요." }, 401);
  const campaign = typeof body?.campaign === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(body.campaign)
    ? body.campaign : "";

  try {
    const crmFingerprint = process.env.CRM_BACKEND === "supabase"
      ? (await import("@/lib/crm/crypto")).crmFingerprint(code) : null;
    const matches = crmFingerprint
      ? [await (await import("@/lib/crm/companies")).resolveFingerprint(crmFingerprint)].filter((company) => company !== null)
      : (await readCompanies()).filter((company) => equal(company.code, code));
    if (matches.length !== 1) return json({ error: "메일로 받은 고객 코드를 확인해 주세요." }, 401);
    const token = crmFingerprint ? createFingerprintSession(crmFingerprint) : createSession(code);
    const company = matches[0];
    // A catalog sent in this response belongs to the document that submitted the
    // code. The authenticated GET still checks its cookie, visit key and live CRM row.
    const withCatalog = request.headers.get("X-Swatches-Initial-Catalog") === "1";
    const acceptsCover = request.headers.get("accept") === "application/x-swatch-cover";
    const verifiedRow = logAccess(company, campaign).then(async () => {
      const images = acceptsCover ? await rowImages(request.nextUrl.searchParams).catch(() => []) : [];
      // Only a logged visit can start the private read. Its first cover and the
      // fresh inventory can now arrive independently from their providers.
      const cover = withCatalog && images.length ? coverResponse(images[0]).catch(() => undefined) : undefined;
      return { images, cover };
    });
    const pendingCatalog = withCatalog
      ? readCatalogData().then(data => projectCatalog(data, company.canViewPrices)).catch(() => undefined) : undefined;
    const { images, cover } = await verifiedRow;
    // V2 can stream the catalog with an empty image list on slow or data-saving connections.
    const earlyCatalog = pendingCatalog && acceptsCover && request.headers.get("X-Swatches-Cover-Version") === "2";
    const catalog = earlyCatalog ? undefined : await pendingCatalog;
    const key = visitKey(token);
    const welcomeName = customerWelcomeName(matches[0].name);
    const metadata = { welcomeName, visitKey: key, images };
    const packed = packCatalog(catalog);
    const line = (earlyCatalog || images.length) && (!catalog || packed) ? JSON.stringify({ ...metadata, ...packed }) : "";
    let response;
    if (line && Buffer.byteLength(line) <= frameLimit) {
      const nextLine = earlyCatalog ? pendingCatalog.then(data => JSON.stringify(packCatalog(data) ?? {})) : undefined;
      response = new NextResponse(leadStream(metadata, line, cover, nextLine), { headers: {
        "Content-Type": "application/x-swatch-cover",
        ...(earlyCatalog && { "X-Swatches-Cover-Version": "2" }),
        "Cache-Control": "private, no-store, no-transform", "CDN-Cache-Control": "no-store",
        "Vercel-CDN-Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
      } });
    } else {
      // The unframed fallback cannot use an already-started image.
      if (cover) void cover.then(result => result?.body?.cancel()).catch(() => undefined);
      response = json({ ok: true, visitKey: key, welcomeName, ...(catalog && { catalog }) });
    }
    response.cookies.set(cookieName, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      maxAge: sessionSeconds,
      path: "/api/swatches",
    });
    return response;
  } catch {
    console.error("swatches_access_source_unavailable");
    return json({ error: "지금은 고객 코드를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요." }, 503);
  }
}
