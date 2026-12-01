import type { NextRequest } from 'next/server';
import { requireApprovalWorker } from '@/lib/crm/approval-actions';
import { CrmError,rpc } from '@/lib/crm/client';
import { failure } from '@/lib/crm/http';
import { json } from '@/app/api/swatches/session';
export const runtime='nodejs';
export async function GET(request:NextRequest){
 try{
  requireApprovalWorker(request.headers);
  if(process.env.CRM_REPLY_CONTROLS_ENABLED!=='true')throw new CrmError(503,'Revision publication is not enabled.');
  return json({drafts:await rpc<Array<Record<string,unknown>>>('crm_pending_reply_revision_publications',{})});
 }catch(error){return failure(error);}
}
