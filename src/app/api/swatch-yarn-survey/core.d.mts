type SurveyGroup = { id:string;label:string;codes:string[] };
export function mint(secret:string|undefined, hash:string, now?:number):string;
export function authenticate(secret:string|undefined, header:string|null, now?:number, expectedHash?:string):string|null;
export function scheduleHash(groups:SurveyGroup[]):string;
export function validatedPut(body:unknown,groups:SurveyGroup[]):{groupId:string;answer:string}|null;
export function backendOrigin(ref:string|undefined):string;
