import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const maxTtl = 48 * 60 * 60;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sigPattern = /^[A-Za-z0-9_-]{43}$/;

function hmac(secret, value) {
  if (!secret || secret.length < 32) throw new Error('Survey disabled');
  return createHmac('sha256', secret).update('yj:swatch-yarn-survey:v1:' + value).digest('base64url');
}
export function scheduleHash(groups) {
  const normalized=groups.map(g=>[g.id,g.label,[...g.codes]]);
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
export function mint(secret, hash, now=Math.floor(Date.now()/1000)) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Survey scope missing');
  const text = randomUUID() + '.' + (now + maxTtl) + '.' + hash;
  return text + '.' + hmac(secret, text);
}
export function authenticate(secret, header, now=Math.floor(Date.now()/1000), expectedHash) {
  const match = /^Bearer ([^. ]{36})\.(\d{10})\.([a-f0-9]{64})\.([^ .]{43})$/.exec(header ?? '');
  if (!match || !uuidPattern.test(match[1]) || !sigPattern.test(match[4])) return null;
  const expires = Number(match[2]);
  if (expires <= now || expires > now + maxTtl || (expectedHash && match[3]!==expectedHash)) return null;
  return timingSafeEqual(Buffer.from(match[4]),Buffer.from(hmac(secret,match.slice(1,4).join('.')))) ? match[1] : null;
}
export function validatedPut(body, groups) {
  if (!body || typeof body!=='object' || Object.keys(body).sort().join(',')!=='answer,groupId') return null;
  if (!groups.some(g=>g.id===body.groupId) || typeof body.answer!=='string') return null;
  const answer=body.answer.trim();
  return answer && answer.length<=64 && !/[\x00-\x1f\x7f<>]/.test(answer) ? {groupId:body.groupId,answer} : null;
}
export function backendOrigin(ref) {
  if (!/^[a-z]{20}$/.test(ref ?? '')) throw new Error('Survey storage disabled');
  return 'https://'+ref+'.supabase.co';
}
