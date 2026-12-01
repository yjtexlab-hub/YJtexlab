import { createHash, createPublicKey, randomUUID, sign, verify } from 'node:crypto';

const maxTtl = 48 * 60 * 60;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sigPattern = /^[A-Za-z0-9_-]{86}$/;
const publicKeyPattern = /^[A-Za-z0-9_-]{59}$/;

function message(value) {
  return Buffer.from('yj:swatch-yarn-survey:v2:' + value);
}
export function scheduleHash(groups) {
  const normalized=groups.map(g=>[g.id,g.label,[...g.codes]]);
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
export function mint(privateKey, hash, now=Math.floor(Date.now()/1000)) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Survey scope missing');
  const text = randomUUID() + '.' + (now + maxTtl) + '.' + hash;
  if (privateKey?.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Invalid signing key');
  return text + '.' + sign(null, message(text), privateKey).toString('base64url');
}
export function authenticate(publicKey, header, now=Math.floor(Date.now()/1000), expectedHash) {
  const match = /^Bearer ([^. ]{36})\.(\d{10})\.([a-f0-9]{64})\.([^ .]{86})$/.exec(header ?? '');
  if (!match || !uuidPattern.test(match[1]) || !sigPattern.test(match[4])) return null;
  const expires = Number(match[2]);
  if (expires <= now || expires > now + maxTtl || (expectedHash && match[3]!==expectedHash)) return null;
  if (!publicKeyPattern.test(publicKey ?? '')) return null;
  try {
    const key = createPublicKey({key:Buffer.from(publicKey,'base64url'),type:'spki',format:'der'});
    const signature = Buffer.from(match[4],'base64url');
    if(key.asymmetricKeyType!=='ed25519'||signature.toString('base64url')!==match[4]) return null;
    return verify(null,message(match.slice(1,4).join('.')),key,signature) ? match[1] : null;
  } catch { return null; }
}
export function isRevokedSurveySession(id, config) {
  return uuidPattern.test(id) && (config ?? '').split(',').slice(0,50)
    .some(candidate => uuidPattern.test(candidate) && candidate === id);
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
