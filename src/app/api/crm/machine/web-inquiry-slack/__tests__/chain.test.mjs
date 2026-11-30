import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const root = new URL('../../../../../../..',import.meta.url);
const dbImport = process.env.YJ_QA_PGLITE_MODULE;
if (!dbImport) throw Error('Set YJ_QA_PGLITE_MODULE to the local QA-only PGlite module');
const {PGlite} = await import(pathToFileURL(dbImport).href);
const db = new PGlite();
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
await db.exec(readFileSync(new URL('supabase/migrations/20261130013900_yj_web_inquiry_slack_ledger.sql',root),'utf8'));
assert.equal((await db.query(`select has_table_privilege('anon','public.yj_web_inquiry_slack_receipts','select') a,
 has_function_privilege('authenticated','public.yj_web_inquiry_slack_enqueue(text,text,integer,text)','execute') b`)).rows[0].a,false);
assert.equal((await db.query(`select has_function_privilege('authenticated','public.yj_web_inquiry_slack_enqueue(text,text,integer,text)','execute') b`)).rows[0].b,false);
await db.exec('SET ROLE service_role;');
const methods={
 yj_web_inquiry_slack_enqueue:['p_key','p_fingerprint','p_row','p_source'],
 yj_web_inquiry_slack_claim:['p_key','p_fingerprint','p_claim'],
 yj_web_inquiry_slack_finish:['p_key','p_fingerprint','p_claim','p_slack_ts'],
};
let failEnqueue=false, connection=false, postFails=false, priv=true;
const rpc=async (name,p) => {
 assert(Object.hasOwn(methods,name)); const params=methods[name].map(k=>p[k]);
 if (failEnqueue && name.endsWith('enqueue')) throw Error('provider queue unavailable');
 return (await db.query(`select public.${name}(${params.map((_,i)=>'$'+(i+1)).join(',')}) v`,params)).rows[0].v;
};
const binding={channel:'C0000000002',team:'T0000000001',owner:'U0000000003',botUser:'U0000000004',botId:'B0000000005'};
const cfg={YJ_WEB_INQUIRY_SLACK_BINDING:JSON.stringify(binding),VERCEL_ENV:'production',YJ_WEB_INQUIRY_SLACK_MODE:'shared-ledger-v1',
 GOOGLE_CONTACT_SPREADSHEET_ID:'synthetic_sheet_never_open',YJ_WEB_INQUIRY_SLACK_SHEET_ID:'synthetic_sheet_never_open',
 GOOGLE_CONTACT_SHEET_NAME:'Fixture',YJ_WEB_INQUIRY_SLACK_SHEET_TAB:'Fixture',YJ_WEB_INQUIRY_SLACK_AFTER_ROW:'11',
 YJ_WEB_INQUIRY_SLACK_HOOK_TOKEN:'synthetic-hook-token-abcdefghijklmnopqrstuvwxyz',
 YJ_WEB_INQUIRY_SLACK_BOT_TOKEN:'xoxb-synthetic-placeholder-never-used',GOOGLE_SERVICE_ACCOUNT_JSON:'{}',
 CONTACT_EMAIL_WEBHOOK_URL:'stub',CONTACT_EMAIL_WEBHOOK_SECRET:'stub' };
const header=['Received At (KST)','Company / Name','Reply-to Email','Subject','Message','Source'];
const rows=new Map();
const scheduled=[]; const sent=[]; const detailReads=[]; const logs=[]; let slackVerified=false, editSource=false, extraMember=false; let legacy=0; let appendN=11;
const next={after:fn=>scheduled.push(fn),NextResponse:{json:Response.json}};
const fixtureGoogle={auth:{GoogleAuth:class{}},sheets:()=>({spreadsheets:{values:{
 get:async q=>{
   assert.equal(q.spreadsheetId,'synthetic_sheet_never_open');
   if(q.range.endsWith('!A1:F1')) return {data:{values:[header]}};
   assert(slackVerified && priv && !extraMember);
   const k=Number(q.range.match(/!A(\d+):F\1$/)[1]); const r=rows.get(k);
   detailReads.push(k);
   return {data:{values:r?[editSource?[...r.slice(0,5),'website/swatches']:r]:[]}};
 },
 append:async query=>{
   assert.equal(query.spreadsheetId,'synthetic_sheet_never_open');
   const row=++appendN;
   rows.set(row,query.requestBody.values[0]);
   return {data:{updates:{updatedRange:`'Fixture'!A${row}:F${row}`}}};
 },
 batchGet:async q=>{
   assert.equal(q.spreadsheetId,'synthetic_sheet_never_open');
   const k=Number(q.ranges[0].match(/!A(\d+):/)[1]); const r=rows.get(k);
   assert.deepEqual(Array.from(q.ranges),[`'Fixture'!A${k}:B${k}`,`'Fixture'!D${k}`,`'Fixture'!F${k}`]);
   return {data:{valueRanges:r?[{values:[[r[0],r[1]]]},{values:[[r[3]]]},{values:[[r[5]]]}]:[]}};
 },
}}})};
const mockSlack=async(url,args)=>{
 const u=new URL(url); assert.equal(u.origin,'https://slack.com'); assert.equal(args.redirect,'error');
 connection=true;
 if (u.pathname.endsWith('/auth.test')) return Response.json({ok:true,team_id:'T0000000001',user_id:'U0000000004',bot_id:'B0000000005'});
 if (u.pathname.endsWith('/conversations.info')) return Response.json({ok:true,channel:{id:'C0000000002',is_private:priv,is_shared:false,is_org_shared:false,is_ext_shared:false,is_archived:false}});
 if (u.pathname.endsWith('/conversations.members')) {
   slackVerified = priv && !extraMember;
   return Response.json({ok:true,members:['U0000000003','U0000000004', ...(extraMember?['U0000000006']:[])]});
 }
 if (u.pathname.endsWith('/chat.postMessage')) {
   const p=JSON.parse(args.body);
   assert.equal(p.channel,'C0000000002'); assert(p.client_msg_id);
   assert(!JSON.stringify(p).includes(cfg.YJ_WEB_INQUIRY_SLACK_BOT_TOKEN));
   assert(!JSON.stringify(p).includes(cfg.YJ_WEB_INQUIRY_SLACK_HOOK_TOKEN));
   assert(p.blocks.filter(b=>b.type==='section').every(b=>b.text.type==='plain_text'&&b.text.text.length<=2700));
   assert.equal(p.unfurl_links,false); assert.equal(p.unfurl_media,false);
   sent.push(p);
   if (postFails) throw Error('transport timed out after provider accepted');
   return Response.json({ok:true,channel:'C0000000002',message:{bot_id:'B0000000005'},ts:'1234567890.123456'});
 }
 throw Error('all other network traffic prohibited');
};
function load(path,libs={}){
 const exports={};const normalized=readFileSync(new URL(path,root),'utf8');
 const out=ts.transpileModule(normalized,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(out,{exports,require:n=>Object.hasOwn(libs,n)?libs[n]:require(n),process:{env:cfg},Buffer,URL,Request,Response,AbortSignal,
   fetch:mockSlack,console:{warn(...args){logs.push(args)},error(...args){logs.push(args)}}});
 return exports;
}
const bridge=load('src/lib/web-inquiry-slack.ts',{'server-only':{},googleapis:{google:fixtureGoogle},'next/server':next,'./crm/client':{rpc,supabaseEnabled:()=>true}});
const contact=load('src/lib/contact.ts');
const map={'@/lib/web-inquiry-slack':bridge,'@/lib/contact':contact,'@/lib/contact-notification':{
 contactRowNumber:s=>Number(s.match(/!A(\d+)/)?.[1]),notifyContactRow:async()=>{legacy+=1;return 'uncertain'}
 },googleapis:{google:fixtureGoogle},'next/server':next};
const ordinary=load('src/app/api/contact/route.ts',map);
const swatch=load('src/app/api/swatches/sheets.ts',{...map,'@/app/swatches/customer-code':{customerCode:()=>{throw Error('fixture should not need customer code normalization')}},'./google-credentials':{readContactGoogleCredentials:async()=>'{}'}});
const cart=load('src/app/api/swatches/inquiry/route.ts',{'@/app/swatches/catalog':load('src/app/swatches/catalog.ts'),
 '../active-session':{readActiveCompany:async()=>({name:'Synthetic fixture',email:'secret-email@example.invalid',canViewPrices:false})},
 '../session':{json:Response.json,sameOrigin:()=>true},
 '../sheets':{recordInquiry:swatch.recordInquiry,readCatalog:async()=>({patterns:[{name:'Fixture',
  variants:[{sku:'demo',color:'Fixture',price:10,rolls:[{id:'one-roll',yards:40}]}]}]})}});
const hook=load('src/app/api/crm/machine/web-inquiry-slack/route.ts',map);
const data={companyName:'Synthetic fixture',replyTo:'secret-email@example.invalid',subject:'Testing saved inquiry',message:'PRIVATE_FIXTURE_BODY\nsecond line <!channel> <@U0000000006> https://example.invalid/'};
const create=(inputs=data)=>ordinary.POST(new Request('http://localhost/api/contact',{method:'POST',body:JSON.stringify(inputs)}));
const request=(row,t=cfg.YJ_WEB_INQUIRY_SLACK_HOOK_TOKEN)=>new Request('http://localhost/api/fixture',{method:'POST',body:JSON.stringify({row}),headers:{Authorization:'Bearer '+t}});
assert.equal((await create()).status,200);
assert.equal(connection,false);assert.equal(legacy,1);assert.equal(scheduled.length,1);
rows.get(12)[0]='46356.54491'; // Actual FORMATTED_VALUE production representation.
await Promise.all([scheduled.shift()(),hook.POST(request(12))]);
assert.equal(sent.length,1);
assert.match(sent[0].blocks[0].text.text,/접수 시각 \(KST\): 2026-11-30 13:04:40/);
assert.match(sent[0].blocks[0].text.text,/회신 이메일: secret-email@example\.invalid/);
assert.equal(sent[0].blocks[1].text.text,'문의 내용\n'+data.message);
const beforeReplay=detailReads.length;
assert.equal((await (await hook.POST(request(12))).json()).status,'existing');
assert.equal(detailReads.length,beforeReplay);
const cartResp=await cart.POST(new Request('http://localhost/api/swatches/inquiry',{method:'POST',
 body:JSON.stringify({items:[{id:'one-roll'}]})}));
assert.equal(cartResp.status,200);
assert.equal((await cartResp.json()).sent,false);
assert.equal(sent.length,1);assert.equal(legacy,2);
rows.get(13)[0]=46356.54491; // Sheets can also return a JSON number.
await scheduled.shift()();assert.equal(sent.length,2);
assert.match(sent[1].blocks[0].text.text,/접수 시각 \(KST\): 2026-11-30 13:04:40/);
assert.equal(sent[1].text,'스와치 롤 구매 문의');
assert.match(sent[1].blocks[1].text.text,/Fixture · Fixture · demo \| one-roll \| 40y × ₩10\/y \| ₩400/);
assert.match(sent[1].blocks[1].text.text,/선택 1롤 · 원단 합계 ₩400 \(배송비 별도\)/);
assert.equal((await hook.POST(request(12,'wrong-secret'))).status,401);
assert.equal((await (await hook.POST(request(11))).json()).status,'ignored');
assert.equal((await hook.POST(request(50))).status,503);
assert.equal((await create()).status,200);
rows.get(14)[0]='2026-11-30 13:04:40';
failEnqueue=true;
await scheduled.shift()();assert.equal(sent.length,2);
failEnqueue=false; assert.equal((await (await hook.POST(request(14))).json()).status,'done');
assert.equal(sent.length,3);
assert.match(sent[2].blocks[0].text.text,/접수 시각 \(KST\): 2026-11-30 13:04:40/);
assert.equal((await create()).status,200);
const beforeDenied=detailReads.length;
priv=false;await scheduled.shift()();assert.equal(sent.length,3);
assert.equal(detailReads.length,beforeDenied);
priv=true;extraMember=true;assert.equal((await hook.POST(request(15))).status,503);
assert.equal(detailReads.length,beforeDenied);
extraMember=false;editSource=true;assert.equal((await hook.POST(request(15))).status,503);
assert.equal(sent.length,3);editSource=false;
priv=true;postFails=true;assert.equal((await hook.POST(request(15))).status,409);
postFails=false;assert.equal((await hook.POST(request(15))).status,409);
assert.equal(sent.length,4);
// Replay a receipt written with the exact old fingerprint, not just this implementation.
assert.equal((await create()).status,200);
const sha=(s)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const previous={p_key:sha(['synthetic_sheet_never_open','Fixture',16]),p_fingerprint:sha(['website/contact',data.companyName,data.subject])};
await rpc('yj_web_inquiry_slack_enqueue',{...previous,p_row:16,p_source:'website/contact'});
const oldClaim=randomUUID();
await rpc('yj_web_inquiry_slack_claim',{...previous,p_claim:oldClaim});
await rpc('yj_web_inquiry_slack_finish',{...previous,p_claim:oldClaim,p_slack_ts:'1234567891.123456'});
const beforeOld=detailReads.length;
await scheduled.shift()();
assert.equal((await (await hook.POST(request(16))).json()).status,'existing');
assert.equal(sent.length,4);assert.equal(detailReads.length,beforeOld);
// Corrupt email and oversized original are handled explicitly without dropping the receipt.
assert.equal((await create()).status,200);
rows.get(17)[0]='12345.5'; // Not a valid operational date: do not reinterpret.
rows.get(17)[2]='invalid email';
rows.get(17)[4]='x'.repeat(2689)+'😀'+'y'.repeat(6000);
await scheduled.shift()();
assert.equal(sent.length,5);
assert.match(sent[4].blocks[0].text.text,/접수 시각 \(KST\): 12345\.5/);
assert.match(sent[4].blocks[0].text.text,/접수 시트에서 확인/);
assert.equal(sent[4].blocks[0].text.text.includes('invalid email'),false);
assert(sent[4].blocks[2].text.text.startsWith('😀'));
assert.equal(sent[4].blocks.at(-1).elements[0].text.text,'원문 더 보기');
assert.match(sent[4].blocks.at(-1).elements[0].url,/#gid=0&range=A17:F17$/);
cfg.VERCEL_ENV='preview';await create();assert.equal(scheduled.length,0);assert.equal((await hook.POST(request(18))).status,404);
const out=(await db.query('select source_row,state from public.yj_web_inquiry_slack_receipts order by source_row')).rows;
assert.deepEqual(out.map(x=>[x.source_row,x.state]),[[12,'sent'],[13,'sent'],[14,'sent'],[15,'uncertain'],[16,'sent'],[17,'sent']]);
assert(!JSON.stringify(logs).includes(cfg.YJ_WEB_INQUIRY_SLACK_BOT_TOKEN));
assert(!JSON.stringify(logs).includes(cfg.YJ_WEB_INQUIRY_SLACK_HOOK_TOKEN));
assert(!JSON.stringify(logs).includes('secret-email@example.invalid'));
assert(!JSON.stringify(logs).includes('PRIVATE_FIXTURE_BODY'));
await db.close();
console.log('PASS: canonical contact + swatches, authoritative Sheet projection, real isolated Postgres ledger, simultaneous event/fallback dedup, route auth, privacy, cutover baseline, missing row, queue retry, and uncertain provider receipt; zero external calls.');
