import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { mint, authenticate, isRevokedSurveySession, scheduleHash, validatedPut, backendOrigin } from './core.mjs';
const fixture=[{id:'fixture',label:'fixture',codes:['X1','X2']}];
const pair=generateKeyPairSync('ed25519'), otherPair=generateKeyPairSync('ed25519');
const spki=key=>key.export({type:'spki',format:'der'}).toString('base64url');
const pub=spki(pair.publicKey), other=spki(otherPair.publicKey), now=1_800_000_000, hash=scheduleHash(fixture);
test('only a fresh, configured, signed capability opens one UUID',()=>{
  const t=mint(pair.privateKey,hash,now), u=mint(pair.privateKey,hash,now);
  assert.equal(authenticate(pub,'Bearer '+t,now,hash),t.split('.')[0]);
  assert.notEqual(authenticate(pub,'Bearer '+t,now),authenticate(pub,'Bearer '+u,now));
  for (const [s,v,n] of [[other,t,now],[pub,t,now+172800],[pub,t,now-1],[pub,t.slice(1),now]]) assert.equal(authenticate(s,'Bearer '+v,n),null);
});
test('signed schedule binds IDs, label and code ordering',()=>{
  const t=mint(pair.privateKey,hash,now);
  for(const changed of [[{...fixture[0],id:'new'}],[{...fixture[0],label:'new'}],[{...fixture[0],codes:['X2','X1']}]])
    assert.equal(authenticate(pub,'Bearer '+t,now,scheduleHash(changed)),null);
});
test('draft inputs and exact host guard',()=>{
 const groupId=fixture[0].id;
 assert.deepEqual(validatedPut({groupId,answer:' 40수 '},fixture),{groupId,answer:'40수'});
 for(const body of [{groupId,answer:'<script>'},{groupId:'X',answer:'40수'},{groupId,answer:'x'.repeat(65)},{groupId,answer:'40수',status:'approved'}]) assert.equal(validatedPut(body,fixture),null);
 assert.throws(()=>backendOrigin('host.example'));
});

test('public keys alone cannot issue links and unconfigured verifier fails closed',()=>{
 const t=mint(pair.privateKey,hash,now);
 assert.throws(()=>mint(pair.publicKey,hash,now));
 assert.equal(authenticate(undefined,'Bearer '+t,now),null);
 assert.equal(authenticate('bad','Bearer '+t,now),null);
 const segments=t.split('.');
 segments[3]=(segments[3][0]==='A'?'B':'A')+segments[3].slice(1);
 assert.equal(authenticate(pub,'Bearer '+segments.join('.'),now),null);
});

test('reset revokes only the replaced, still valid session',()=>{
 const previous=authenticate(pub,'Bearer '+mint(pair.privateKey,hash,now),now,hash);
 const fresh=authenticate(pub,'Bearer '+mint(pair.privateKey,hash,now),now,hash);
 assert.ok(previous && fresh && previous!==fresh);
 assert.ok(isRevokedSurveySession(previous,previous));
 assert.equal(isRevokedSurveySession(fresh,previous),false);
 for(const bad of [undefined,'*',previous+'x',previous.slice(0,-1), 'prefix-'+previous]) assert.equal(isRevokedSurveySession(previous,bad),false);
});
