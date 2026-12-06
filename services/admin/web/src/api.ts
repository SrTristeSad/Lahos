export type Role='owner'|'moderator'|'auditor';
export type Administrator={id:string;username:string;role:Role;disabledAt:string|null;createdAt:string};
export type Session={accessToken:string;expiresIn:number;administrator:Administrator};
export type Page<T>={items:T[];nextCursor:string|null};
export type ReportState='open'|'dismissed'|'escalated';
export type Report={id:string;targetType:string;targetId:string;containerId:string|null;category:string;evidenceText?:string;state:ReportState;createdAt:string;reviewedAt:string|null;reviewerId:string|null;decisionNote:string|null};
export type Penalty={id:string;administratorId:string;targetProfileId:string;action:'suspend'|'reinstate';reason:string;state:string;createdAt:string;completedAt:string|null;resultSuspended:boolean|null};
export type Removal={id:string;reportId:string;administratorId:string;targetType:string;targetId:string;reason:string;state:string;createdAt:string;completedAt:string|null};
export type Audit={id:string;administratorId:string;action:string;targetId:string|null;createdAt:string};
export class ApiError extends Error {
 constructor(public status:number,message:string){super(message);}
}
const messages:Record<number,string>={400:'Dados inválidos.',401:'Credenciais inválidas ou sessão encerrada.',403:'Acesso não autorizado.',404:'Registro indisponível.',409:'O registro foi alterado ou a operação conflita com uma anterior.',429:'Muitas tentativas. Tente novamente mais tarde.',503:'Serviço temporariamente indisponível.'};
export async function request<T>(path:string,options:{token?:string;method?:'GET'|'POST'|'PUT';body?:unknown;signal?:AbortSignal}={}):Promise<T>{
 if(!path.startsWith('/')||path.startsWith('//')||path.includes('\\'))throw new Error('Rota inválida.');
 const {token,method='GET',body,signal}=options;
 let response:Response;
 try{
  response=await fetch('/admin/v1'+path,{method,headers:{accept:'application/json',...(token?{authorization:'Bearer '+token}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});
 }catch(e){if(signal?.aborted)throw e;throw new ApiError(0,'Não foi possível confirmar a resposta do servidor. Atualize a lista antes de tentar novamente.');}
 if(!response.ok)throw new ApiError(response.status,messages[response.status]??'Falha na API administrativa.');
 if(response.status===204)return undefined as T;
 if(!response.headers.get('content-type')?.includes('application/json'))throw new ApiError(0,'Resposta inesperada da API.');
 return await response.json() as T;
}
export function pagePath(path:string,cursor?:string|null,state?:ReportState){
 const params=new URLSearchParams();
 if(cursor)params.set('cursor',cursor);
 if(state)params.set('state',state);
 return path+(params.size?'?'+params:'');
}

export type ProfileTarget={profileId:string;displayName:string|null;deleted:boolean;ageVerified:boolean;suspended:boolean};
export type Client=<T>(path:string,opts?:{method?:'GET'|'POST'|'PUT';body?:unknown;signal?:AbortSignal})=>Promise<T>;
