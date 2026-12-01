import {createHmac,timingSafeEqual,randomBytes} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const digestPattern=/^[0-9a-f]{64}$/;
const timestamp=/^[0-9]{10,}\.[0-9]{6}$/;
const limits={app:'A0CM3GV4D34',team:'T0C99EN4JHM',channel:'C0CLX6YM77D',owner:'U0CAK75RSAC',bot:'B0CMY414HPS'};
const mac=(secret,s,purpose)=>createHmac('sha256',secret).update(purpose+s).digest('base64url');
const ok=(a,b)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function verifiedReplyControl(raw,headers,secret,now=Math.floor(Date.now()/1000)){
 if(!secret||secret.length<16||typeof raw!=='string'||Buffer.byteLength(raw)>262144)return null;
 const t=headers.get('x-slack-request-timestamp')??'', v=headers.get('x-slack-signature')??'';
 if(!/^\d{10}$/.test(t)||Math.abs(now-Number(t))>300||!/^v0=[a-f0-9]{64}$/.test(v))return null;
 if(!ok(v,'v0='+createHmac('sha256',secret).update('v0:'+t+':'+raw).digest('hex')))return null;
 try{
  const p=JSON.parse(new URLSearchParams(raw).get('payload'));const a=p.actions?.[0],c=p.container,m=p.message;
  if(p.type!=='block_actions'||p.api_app_id!==limits.app||p.team?.id!==limits.team||p.user?.id!==limits.owner||p.user?.is_bot||
     p.channel?.id!==limits.channel||c?.channel_id!==limits.channel||c?.type!=='message'||c.is_ephemeral||
     p.actions?.length!==1||!timestamp.test(c.message_ts)||m?.ts!==c.message_ts||m.bot_id!==limits.bot)return null;
  const [id,digest,extra]=typeof a?.value==='string'?a.value.split(':'):[];
  if(extra!==undefined||!uuid.test(id??'')||!digestPattern.test(digest??'')||!['crm_edit','crm_hold'].includes(a.action_id))return null;
  return {id,digest,ts:c.message_ts,actor:limits.owner,action:a.action_id};
 }catch{return null;}
}
export function editCapability(secret,decision,now=Math.floor(Date.now()/1000)){
 if(!secret||secret.length<16||decision?.action!=='crm_edit'||decision.actor!==limits.owner||
    !uuid.test(decision.id)||!digestPattern.test(decision.digest)||!timestamp.test(decision.ts))throw Error('unauthorized');
 const d=Buffer.from(JSON.stringify([decision.id,decision.digest,decision.ts,now+480,randomBytes(12).toString('hex')])).toString('base64url');
 return d+'.'+mac(secret,d,'yjtexlab:crm:slack-reply-edit:v1:');
}
export function verifyEditRequest(secret,token,verifiedAdminEmail,requestOrigin,now=Math.floor(Date.now()/1000)){
 if(!secret||secret.length<16||requestOrigin!=='https://yjtexlab.com'||!['hello@yjtexlab.com','yjtexlab@gmail.com'].includes(verifiedAdminEmail)||
    typeof token!=='string'||token.length>768)return null;
 const kv=/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
 if(!kv||!ok(kv[2],mac(secret,kv[1],'yjtexlab:crm:slack-reply-edit:v1:')))return null;
 try{
  const p=JSON.parse(Buffer.from(kv[1],'base64url').toString('utf8'));
  if(!Array.isArray(p)||p.length!==5)return null;
  const [id,digest,ts,exp,nonce]=p;
  if(!uuid.test(id)||!digestPattern.test(digest)||!timestamp.test(ts)||!Number.isSafeInteger(exp)||exp<=now||exp>now+480||!/^[0-9a-f]{24}$/.test(nonce))return null;
  return {id,digest,ts,actor:limits.owner};
 }catch{return null;}
}
