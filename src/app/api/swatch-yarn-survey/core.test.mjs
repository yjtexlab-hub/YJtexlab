import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mint, authenticate, scheduleHash, validatedPut, backendOrigin } from './core.mjs';
const fixture=[{id:'fixture',label:'fixture',codes:['X1','X2']}];
const secret='x'.repeat(32), other='y'.repeat(32), now=1_800_000_000, hash=scheduleHash(fixture);
test('only a fresh, configured, signed capability opens one UUID',()=>{
  const t=mint(secret,hash,now), u=mint(secret,hash,now);
  assert.equal(authenticate(secret,'Bearer '+t,now,hash),t.split('.')[0]);
  assert.notEqual(authenticate(secret,'Bearer '+t,now),authenticate(secret,'Bearer '+u,now));
  for (const [s,v,n] of [[other,t,now],[secret,t,now+172800],[secret,t,now-1],[secret,t.slice(1),now]]) assert.equal(authenticate(s,'Bearer '+v,n),null);
});
test('signed schedule binds IDs, label and code ordering',()=>{
  const t=mint(secret,hash,now);
  for(const changed of [[{...fixture[0],id:'new'}],[{...fixture[0],label:'new'}],[{...fixture[0],codes:['X2','X1']}]])
    assert.equal(authenticate(secret,'Bearer '+t,now,scheduleHash(changed)),null);
});
test('draft inputs and exact host guard',()=>{
 const groupId=fixture[0].id;
 assert.deepEqual(validatedPut({groupId,answer:' 40수 '},fixture),{groupId,answer:'40수'});
 for(const body of [{groupId,answer:'<script>'},{groupId:'X',answer:'40수'},{groupId,answer:'x'.repeat(65)},{groupId,answer:'40수',status:'approved'}]) assert.equal(validatedPut(body,fixture),null);
 assert.throws(()=>backendOrigin('host.example'));
});
