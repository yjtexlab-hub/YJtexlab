// Offline fragment: after existing verifySlackSignature, before existing slackDecision.
import { crmSlack } from '@/lib/crm/slack-verification';
import { editCapability,verifiedReplyControl } from '@/lib/crm/edit-gate.mjs';
import { rpc,CrmError } from '@/lib/crm/client';
import { after } from 'next/server';
import { json } from '@/app/api/swatches/session';
function verifiedResponseUrl(raw:string) {
 const data=JSON.parse(new URLSearchParams(raw).get('payload')??'null');
 const input=data?.response_url;
 if(typeof input!=='string'||input.length>512)return null;
 try {
  const url=new URL(input);
  if(url.origin!=='https://hooks.slack.com'||url.username||url.password||url.search||url.hash||
      !/^\/(?:actions|app-actions)\/[A-Z0-9]{8,32}\/[A-Za-z0-9-]+\/[A-Za-z0-9_-]+$/.test(url.pathname))return null;
  return url;
 }catch{return null;}
}
async function postPrivate(url:URL,text:string) {
 const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},redirect:'error',
  signal:AbortSignal.timeout(3500),body:JSON.stringify({response_type:'ephemeral',text,replace_original:false,unfurl_links:false,unfurl_media:false})});
 if(!response.ok)throw Error('reply interaction notification rejected');
}
export async function handleReplyControls(raw:string,headers:Headers) {
 const key=process.env.CRM_SLACK_SIGNING_SECRET;
 const control=verifiedReplyControl(raw,headers,key);
 if(!control)return null;
 if(control.actor!==crmSlack.approver)throw new CrmError(403,'관리 권한이 없습니다.');
 const endpoint=verifiedResponseUrl(raw);
 if(!endpoint)throw new CrmError(409,'Slack에서 회신 링크를 열 수 없습니다.');
 if(control.action==='crm_hold'){
  after(async()=>{
   let notice='보류하지 못했습니다. 상태를 확인해 주세요.';
   try {
    const r=await rpc<Record<string,unknown>>('crm_hold_pending_reply',{p_id:control.id,p_digest:control.digest,p_message_ts:control.ts,p_actor:control.actor});
    if(!r.error)notice='보류로 기록했어요. 이 초안은 발송하지 않습니다.';
   }catch{ /* No raw messages or response capability in logs. */ }
   try{await postPrivate(endpoint,notice);}catch{console.error('crm_slack_hold_notice_unavailable');}
  });
 }else{
  const url='https://yjtexlab.com/crm-reply-edit/index.html#token='+editCapability(key,control);
  after(async()=>{
   try{await postPrivate(endpoint,'<'+url+'|제목과 본문 수정> · 저장해도 메일은 바로 발송되지 않아요.');}
   catch{console.error('crm_slack_edit_notice_unavailable');}
  });
 }
 return json({});
}
