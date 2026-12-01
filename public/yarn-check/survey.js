'use strict';
const by=id=>document.getElementById(id);
const raw=location.hash.slice(1);
let token='';
try { token=raw.startsWith('token=')?new URLSearchParams(raw).get('token'):decodeURIComponent(raw); } catch {}
// The share token stays in the URL fragment, never in any HTTP URL or persistent storage.
let groups=[],answers={},receipt='',index=0,busy=false,review=false,photoIndex=0,photoGeneration=0,photoObject='',photoKey='';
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
 const g=groups[index],group=by('group');
 group.textContent=(index+1)+' / '+groups.length+' · '+(g.label||g.codes.join(' · '));
 group.title=g.codes.join(' · ');
 const current=answers[g.id];
 by('selected').textContent=current?'저장: '+current:'아직 답변 없음';
 by('prev').disabled=busy||index===0;by('next').disabled=busy||index>=groups.length-1;
 const photos=by('photos'), select=by('photoSelect');
 select.replaceChildren(...g.images.map((entry,i)=>{const o=elem('option',g.codes[i]||entry.alt||'사진 '+(i+1));o.value=String(i);return o;}));
 select.value=String(photoIndex);select.hidden=g.images.length<2;
 select.onchange=()=>{photoIndex=Number(select.value);render();};
 const file=g.images[photoIndex],src=file&&imageUrl(file.url),key=g.id+':'+photoIndex+':'+src;
 if(key!==photoKey){
  photoKey=key;photos.replaceChildren();
  const generation=++photoGeneration;
  if(photoObject){URL.revokeObjectURL(photoObject);photoObject='';}
  if(src){
   const figure=elem('figure'), image=elem('img');
   figure.className='photo';image.alt=file.alt||g.codes[photoIndex];image.decoding='async';
   figure.append(image);photos.append(figure);
   fetch(src,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'}).then(async r=>{
    if(!r.ok||!/^image\/(webp|jpeg|png)(;|$)/i.test(r.headers.get('content-type')||''))throw Error('photo');
    return r.blob();
   }).then(blob=>{
    if(generation!==photoGeneration)return;
    photoObject=URL.createObjectURL(blob);image.src=photoObject;
   }).catch(()=>{if(generation===photoGeneration)image.replaceWith(elem('p','사진을 불러오지 못했습니다. 나중에 다시 확인해 주세요.'));});
  }else photos.append(elem('p','표시할 수 있는 사진이 없습니다.'));
 }
 const choices=by('choices');choices.replaceChildren();
 const standard=['20수','30수','40수','50수','60수','80수','100수','모름'];
 for(const v of [...standard,'직접 입력']){
  const b=elem('button',v);b.type='button';b.disabled=busy||!!receipt;
  b.setAttribute('aria-pressed',String(current===v||(v==='직접 입력'&&!!current&&!standard.includes(current))));
  b.onclick=()=>{if(v==='직접 입력'){by('customAnswer').value=current&&!standard.includes(current)?current:'';by('customDialog').showModal();by('customAnswer').focus();}else save(v);};choices.append(b);}
 const list=by('answers');list.replaceChildren();
 groups.forEach((row,i)=>{const b=elem('button',row.codes.join(' · ')+' : '+(answers[row.id]||'미응답')+(receipt?'':' · 수정'));b.disabled=busy;b.onclick=()=>jump(i);list.append(b);});
}
function jump(i){if(busy||i<0||i>=groups.length)return;index=i;photoIndex=0;review=false;render();by('group').tabIndex=-1;by('group').focus({preventScroll:true});}
async function save(answer){
 if(busy||receipt||!answer.trim())return;
 const id=groups[index].id,wasAnswered=!!answers[id];busy=true;render();message('서버에 답변을 저장하는 중입니다.');
 try{await request('PUT',{groupId:id,answer:answer.trim()});answers[id]=answer.trim();message('답변을 저장했어요.');if(!wasAnswered&&index+1<groups.length&&!answers[groups[index+1].id]){index++;photoIndex=0;}}
 catch{message('저장하지 못했습니다. 이전 서버 답변은 그대로입니다. 다시 선택해 주세요.');}
 finally{busy=false;render();}
}
by('cancelCustom').onclick=()=>by('customDialog').close();
by('prev').onclick=()=>jump(index-1);by('next').onclick=()=>jump(index+1);
by('toggle').onclick=()=>{review=!review;render();};
by('custom').onsubmit=e=>{e.preventDefault();const answer=by('customAnswer').value;by('customDialog').close();save(answer);};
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
  message(receipt?'제출 완료 · 접수 번호: '+receipt:groups.length?(Object.keys(answers).length?'저장한 답변을 이어서 확인하세요.':'사진을 보고 번수를 선택하세요.'):'확인할 원단이 없습니다.');render();
 }catch(error){message(error.message==='410'?'이 링크는 교체됐어요. 새로 받은 링크로 열어 주세요.':'서버에서 설문을 불러오지 못했습니다. 인증 링크를 다시 확인해 주세요.');}
})();
