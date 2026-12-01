// Offline candidate: src/app/api/crm/slack/reply-edit/route.ts
import type { NextRequest } from 'next/server';
import { assertOrigin,bodyObject,requireAdmin } from '@/lib/crm/auth';
import { rpc,CrmError } from '@/lib/crm/client';
import { verifyEditRequest } from '@/lib/crm/edit-gate.mjs';
import { failure } from '@/lib/crm/http';
import { json } from '@/app/api/swatches/session';
export const runtime='nodejs';
export async function POST(request:NextRequest) {
 try {
  if(process.env.CRM_REPLY_CONTROLS_ENABLED!=='true')throw new CrmError(503,'답장 수정 기능은 아직 활성화되지 않았습니다.');
  assertOrigin(request); const admin=await requireAdmin(request);
  const body=await bodyObject(request);
  const grant=verifyEditRequest(process.env.CRM_SLACK_SIGNING_SECRET,body.token,admin.email,request.headers.get('origin'));
  if(!grant)throw new CrmError(403,'권한이 없거나 수정 링크가 만료됐습니다.');
  const p={p_id:grant.id,p_digest:grant.digest,p_message_ts:grant.ts,p_actor:grant.actor};
  if(body.action==='load'&&Object.keys(body).sort().join(',')==='action,token'){
   const result=await rpc<Record<string,unknown>>('crm_pending_reply_edit_view',p);
   if(result.error)throw new CrmError(409,'다시 수정 가능한 초안을 열어 주세요.');
   return json({approval:result});
  }
  if(body.action!=='revise'||Object.keys(body).sort().join(',')!=='action,subject,textBody,token'
   ||typeof body.subject!=='string'||!body.subject.trim()||body.subject.length>998||/[\u0000-\u001f\u007f]/.test(body.subject)
   ||typeof body.textBody!=='string'||!body.textBody.trim()||body.textBody.length>6000||/\u0000/.test(body.textBody))
   throw new CrmError(400,'제목과 본문을 확인해 주세요.');
  const result=await rpc<Record<string,unknown>>('crm_revise_pending_reply',{...p,p_subject:body.subject,p_text_body:body.textBody});
  if(result.error)throw new CrmError(409,'초안이 변경됐거나 수정할 수 없는 상태입니다. 새로고침해 주세요.');
  return json({approval:{id:result.id,state:result.state,reused:result.reused}});
 }catch(error){return failure(error);}
}
