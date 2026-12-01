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
  const id=request.nextUrl.searchParams.get('id');
  if(id!==null) {
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))throw new CrmError(400,'Invalid publication ID.');
   const publication=await rpc<Record<string,unknown>>('crm_pending_reply_publication_by_id',{p_id:id});
   if(!publication.id)throw new CrmError(404,'Publication not found.');
   return json({contractVersion:1,publication});
  }
  const drafts=await rpc<unknown>('crm_pending_initial_reply_publications',{p_after:after});
  if(!Array.isArray(drafts))throw new CrmError(503,'Reply publication discovery is unavailable.');
  return json({contractVersion:1,drafts});
 }catch(error){return failure(error);}
}
