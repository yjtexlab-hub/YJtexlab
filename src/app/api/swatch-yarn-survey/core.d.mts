import type { KeyObject } from "node:crypto";
type SurveyGroup = { id:string;label:string;codes:string[] };
export function mint(privateKey:KeyObject, hash:string, now?:number):string;
export function authenticate(publicKey:string|undefined, header:string|null, now?:number, expectedHash?:string):string|null;
export function scheduleHash(groups:SurveyGroup[]):string;
export function isRevokedSurveySession(id:string, config?:string):boolean;
export function validatedPut(body:unknown,groups:SurveyGroup[]):{groupId:string;answer:string}|null;
export function backendOrigin(ref:string|undefined):string;
