import { type NextRequest, NextResponse } from "next/server";
import { readYarnGroups } from "./catalog";
import { authenticate, backendOrigin, isRevokedSurveySession, scheduleHash, validatedPut } from "./core.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: {
    "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store", "Vary": "Authorization",
    "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer",
  } });
}

async function store(input: Record<string, unknown>) {
  // Reuse the exact existing server-only backend only if it matches a
  // separately configured survey pin. No inferred origin or project fallback.
  const origin = backendOrigin(process.env.SWATCH_YARN_SURVEY_PROJECT_REF);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (process.env.CRM_BACKEND !== "supabase" || process.env.SUPABASE_URL !== origin ||
      !key || key.length < 32) throw new Error("Survey storage disabled");
  const res = await fetch(origin + "/rest/v1/rpc/swatch_yarn_survey_operation", {
    method: "POST", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(5000),
    headers: {"Content-Type":"application/json",apikey:key,Authorization:"Bearer "+key},
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("Survey storage unavailable");
  return await res.json() as { status: string; answers?: Record<string,string>; receipt?: string | null };
}

async function handle(request: NextRequest, operation: "read"|"put"|"final") {
  try {
    if (process.env.SWATCH_YARN_SURVEY_ENABLED !== "true") return reply({error:"unavailable"},503);
    if (operation !== "read" && request.headers.get("origin") !== request.nextUrl.origin)
      return reply({error:"origin"},403);
    const id = authenticate(process.env.SWATCH_YARN_SURVEY_PUBLIC_KEY,request.headers.get("authorization"));
    if (!id) return reply({error:"unauthorized"},401);
    if (isRevokedSurveySession(id,process.env.SWATCH_YARN_SURVEY_REVOKED_SESSION_IDS)) return reply({error:"superseded"},410);
    const groups=await readYarnGroups();
    if (!authenticate(process.env.SWATCH_YARN_SURVEY_PUBLIC_KEY,request.headers.get("authorization"),undefined,scheduleHash(groups)))
      return reply({error:"scope_changed"},409);
    if (!groups.length || new Set(groups.map(g=>g.id)).size!==groups.length)
      return reply({error:"catalog"},503);
    let payload={};
    if (operation==="put") {
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""))
        return reply({error:"invalid"},400);
      const reader=request.body?.getReader();
      if (!reader) return reply({error:"invalid"},400);
      const chunks: Uint8Array[]=[];let n=0;
      for (;;) {
        const {done,value}=await reader.read(); if(done)break;
        n+=value.byteLength;
        if(n>1024){await reader.cancel();return reply({error:"invalid"},413);}
        chunks.push(value);
      }
      let body: unknown;
      try {body=JSON.parse(Buffer.concat(chunks).toString("utf8"));} catch {return reply({error:"invalid"},400);}
      const item=validatedPut(body,groups);
      if(!item)return reply({error:"invalid"},400);
      payload={p_group:item.groupId,p_answer:item.answer};
    }
    const got=await store({p_id:id,p_op:operation,p_group:null,p_answer:null,
      p_expected:groups.map(g=>g.id),...payload});
    if(got.status==="finalized")return reply({error:"finalized",receipt:got.receipt},409);
    if(got.status==="incomplete")return reply({error:"incomplete"},409);
    if(got.status==="rate")return reply({error:"rate"},429);
    if(got.status!=="ok")return reply({error:"unavailable"},503);
    return reply({...(operation==="read" ? {groups,answers:got.answers ?? {}} : {}),
      receipt:got.receipt ?? null});
  } catch {return reply({error:"unavailable"},503);}
}
export function GET(req:NextRequest){return handle(req,"read");}
export function PUT(req:NextRequest){return handle(req,"put");}
export function POST(req:NextRequest){return handle(req,"final");}
