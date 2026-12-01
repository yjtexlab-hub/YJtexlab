export interface EditBinding {id:string;digest:string;ts:string;actor:string}
export interface ReplyControl extends EditBinding {action:'crm_edit'|'crm_hold'}
export function verifiedReplyControl(raw:string,headers:Headers,secret:string|undefined,now?:number):ReplyControl|null;
export function editCapability(secret:string|undefined,decision:ReplyControl,now?:number):string;
export function verifyEditRequest(secret:string|undefined,token:unknown,verifiedAdminEmail:string,requestOrigin:string|null,now?:number):EditBinding|null;
