'use strict';
const node=id=>document.getElementById(id);
const token=new URLSearchParams(location.hash.slice(1)).get('token');
const status=(text)=>{node('status').textContent=text;};
async function request(action, data={}){
 const r=await fetch('/api/crm/slack/reply-edit',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({action,token,...data})});
 if(!r.ok)throw new Error(String(r.status));return r.json();
}
(async()=>{
 if(!token){status('Slack 카드의 수정 버튼으로 열어 주세요.');return;}
 try{
  const j=(await request('load')).approval;
  if(!j||['to','subject','textBody'].some(k=>typeof j[k]!=='string'))throw Error('bad');
  node('to').textContent=j.to;node('subject').value=j.subject;node('body').value=j.textBody;
  node('form').hidden=false;status('');
 }catch(e){
  node('login').hidden=e.message!=='401';status(e.message==='401'?'회사 CRM 로그인이 필요합니다.':'수정 가능한 초안이 아니거나 링크가 만료됐습니다.');
 }
})();
node('form').addEventListener('submit',async e=>{
 e.preventDefault();if(node('save').disabled)return;node('save').disabled=true;
 try{
  const r=(await request('revise',{subject:node('subject').value,textBody:node('body').value})).approval;
  if(!r?.id||r.state!=='draft')throw Error('not_saved');
  node('form').hidden=true;status('수정한 초안을 저장했어요. 아직 메일은 발송되지 않았습니다.');
 }catch{status('저장을 확인하지 못했어요. 메일은 발송되지 않았습니다. 다시 확인해 주세요.');node('save').disabled=false;}
});
