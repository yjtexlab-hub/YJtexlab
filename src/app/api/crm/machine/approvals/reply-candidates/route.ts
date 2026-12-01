import type { NextRequest } from 'next/server';
import { requireApprovalWorker } from '@/lib/crm/approval-actions';
import { rpc,CrmError } from '@/lib/crm/client';
import { failure } from '@/lib/crm/http';
import { json } from '@/app/api/swatches/session';
export const runtime='nodejs';
export async function GET(request:NextRequest) {
 try {
  requireApprovalWorker(request.headers);
  const after=process.env.CRM_REPLY_CANDIDATES_AFTER??'';
  if(process.env.CRM_REPLY_CONTROLS_ENABLED!=='true'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(after)||!Number.isFinite(Date.parse(after)))throw new CrmError(503,'Reply candidate discovery is disabled.');
  const cursorAt=request.nextUrl.searchParams.get('cursorAt');
  const cursorId=request.nextUrl.searchParams.get('cursorId');
  if((cursorAt===null)!==(cursorId===null) || (cursorAt!==null &&
     (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursorAt)||!Number.isFinite(Date.parse(cursorAt))||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(cursorId??''))))
      throw new CrmError(400,'Invalid reply candidate cursor.');
  const raw=await rpc<unknown>('crm_initial_reply_candidates',{p_after:after,p_cursor_at:cursorAt,p_cursor_id:cursorId});
  if(!Array.isArray(raw))throw new CrmError(503,'Reply candidate discovery is unavailable.');
  const last=raw.length===12?raw[raw.length-1]:null;
  const candidates=raw.map(({receivedAt,...row})=>row);
  const nextCursor=last?{receivedAt:last.receivedAt,id:last.id}:null;
  return json({contractVersion:1,candidates,nextCursor});
 }catch(error){return failure(error);}
}
