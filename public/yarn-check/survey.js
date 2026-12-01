'use strict';
const by=id=>document.getElementById(id);
const raw=location.hash.slice(1);
let token='';
try { token=raw.startsWith('token=')?new URLSearchParams(raw).get('token'):decodeURIComponent(raw); } catch {}
// The share token stays in the URL fragment, never in any HTTP URL or persistent storage.
let groups=[],answers={},receipt='',index=0,busy=false,review=false,photoIndex=0,photoGeneration=0,photoObject='';
const endpoint='/api/swatch-yarn-survey';
function message(v){by('status').textContent=v;}
async function request(method, body){
 const r=await fetch(endpoint,{method,credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Error(String(r.status));
 return r.status===204?null:r.json();
}
function elem(tag,label){const a=document.createElement(tag);if(label!==undefined)a.textContent=label;return a;}
function imageUrl(value){
 try {const u=new URL(value,location.origin);return u.origin===location.origin&&['https:','http:'].includes(u.protocol)?u.href:'';} catch {return '';}
}
function render(){
 const done=groups.filter(g=>Object.hasOwn(answers,g.id)&&answers[g.id]).length;
 by('progress').textContent=done+' / '+groups.length+'개 답변';
 by('meter').max=Math.max(1,groups.length);by('meter').value=done;
 by('work').hidden=review||!groups.length;by('review').hidden=!review;by('actions').hidden=!groups.length;
 by('toggle').textContent=review?'원단별 입력으로 돌아가기':'전체 답변 검토';
 by('toggle').disabled=busy;by('submit').disabled=busy||!!receipt||done!==groups.length;
 if(!groups.length)return;
 const g=groups[index];by('group').textContent=(index+1)+'. '+g.codes.join(' · ');
 by('prev').disabled=busy||index===0;by('next').disabled=busy||index>=groups.length-1;
 const photos=by('photos'), tabs=by('photoTabs');
 photos.replaceChildren(); tabs.replaceChildren();
 const generation=++photoGeneration;
 if(photoObject){URL.revokeObjectURL(photoObject);photoObject='';}
 const file=g.images[photoIndex],src=file&&imageUrl(file.url);
 if(src){
  const figure=elem('figure'), image=elem('img'), info=elem('figcaption',file.alt||g.codes[photoIndex]);
  figure.className='photo'; image.alt=file.alt||g.codes[photoIndex]; image.decoding='async';
  figure.append(image,info);photos.append(figure);
  fetch(src,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'}).then(async r=>{
   if(!r.ok||!/^image\/(webp|jpeg|png)(;|$)/i.test(r.headers.get('content-type')||''))throw Error('photo');
   return r.blob();
  }).then(blob=>{
   if(generation!==photoGeneration)return;
   photoObject=URL.createObjectURL(blob);image.src=photoObject;
  }).catch(()=>{if(generation===photoGeneration)image.replaceWith(elem('p','사진을 불러오지 못했습니다. 이 품번은 건너뛰지 말고 나중에 다시 확인해 주세요.'));});
 }else photos.append(elem('p','표시할 수 있는 사진이 없습니다.'));
 g.images.forEach((entry,i)=>{
   const b=elem('button',g.codes[i]||entry.alt||'사진 '+(i+1));
   b.type='button';b.className='photo-tab';b.setAttribute('aria-pressed',String(i===photoIndex));
   b.onclick=()=>{photoIndex=i;render();};tabs.append(b);
 });
 const choices=by('choices');choices.replaceChildren();
 for(const v of ['20수','30수','40수','50수','60수','80수','100수','모름','직접 입력']){
  const b=elem('button',v);b.disabled=busy||!!receipt;b.setAttribute('aria-pressed',String(answers[g.id]===v));b.onclick=()=>{if(v==='직접 입력'){by('custom').hidden=false;by('customAnswer').focus();}else save(v);};choices.append(b);}
 by('custom').hidden=true;by('customAnswer').value='';
 const list=by('answers');list.replaceChildren();
 groups.forEach((row,i)=>{const b=elem('button',row.codes.join(' · ')+' : '+(answers[row.id]||'미응답')+(receipt?'':' · 수정'));b.disabled=busy;b.onclick=()=>jump(i);list.append(b);});
}
function jump(i){index=i;photoIndex=0;review=false;render();by('group').tabIndex=-1;by('group').focus();}
async function save(answer){
 if(busy||receipt||!answer.trim())return;
 const id=groups[index].id;busy=true;render();message('서버에 답변을 저장하는 중입니다.');
 try{await request('PUT',{groupId:id,answer:answer.trim()});answers[id]=answer.trim();message('답변을 저장했어요.');const missing=groups.findIndex((g,i)=>i>index&&!answers[g.id]);if(missing!==-1){index=missing;photoIndex=0;}else if(groups.every(g=>answers[g.id])){review=true;}}
 catch{message('저장하지 못했습니다. 이전 서버 답변은 그대로입니다. 다시 선택해 주세요.');}
 finally{busy=false;render();}
}
by('chooseCount').onclick=()=>{by('choose-count').scrollIntoView({block:'start'});by('choices').querySelector('button')?.focus({preventScroll:true});};
by('prev').onclick=()=>jump(index-1);by('next').onclick=()=>jump(index+1);
by('toggle').onclick=()=>{review=!review;render();};
by('custom').onsubmit=e=>{e.preventDefault();save(by('customAnswer').value);};
by('submit').onclick=async()=>{
 if(busy||receipt||groups.some(g=>!answers[g.id]))return;
 if(!review){review=true;render();message('답변을 확인한 뒤 제출 완료를 눌러 주세요.');return;}
 busy=true;render();message('서버에 최종 제출하는 중입니다.');
 try{const result=await request('POST',{});if(!result?.receipt)throw Error('receipt_missing');receipt=result.receipt;message('최종 제출이 접수됐습니다. 접수 번호: '+receipt);}
 catch{message('접수를 확인하지 못했습니다. 서버 상태를 다시 확인하기 전에는 반복 제출하지 마세요.');try{const fresh=await request('GET');if(fresh.receipt){receipt=fresh.receipt;message('최종 제출이 접수됐습니다. 접수 번호: '+receipt);}}catch{}}
 finally{busy=false;render();}
};
(async()=>{if(!token){message('인증이 있는 설문 링크로 다시 열어 주세요.');return;}
 try {const result=await request('GET');if(!Array.isArray(result.groups)||!result.groups.every(g=>typeof g.id==='string'&&Array.isArray(g.codes)&&Array.isArray(g.images)))throw Error('shape');
  groups=result.groups;answers=Object.assign(Object.create(null),result.answers||{});receipt=result.receipt||'';const unanswered=groups.findIndex(g=>!answers[g.id]);if(unanswered>=0)index=unanswered;if(receipt)review=true;
  message(receipt?'제출 완료 · 접수 번호: '+receipt:groups.length?'서버에 저장된 답변을 불러왔습니다.':'확인할 원단이 없습니다.');render();
 }catch{message('서버에서 설문을 불러오지 못했습니다. 인증 링크를 다시 확인해 주세요.');}
})();
