import React,{useRef,useState} from 'react';
import {ApiError} from './api';
import type {Client,ProfileTarget,Administrator,Penalty,Removal} from './api';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const errorText=(e:unknown)=>e instanceof ApiError?e.message:'Não foi possível confirmar a resposta.';
type Operation={operationId:string;reason:string};
type PenaltyBody=Operation&{targetProfileId:string;action:'suspend'|'reinstate'};
type RemovalBody=Operation&{reportId:string};
type Result=Penalty|Removal;
const uncertain=(e:unknown)=>!(e instanceof ApiError)||e.status===0||e.status>=500;
function newId(){
 if(!globalThis.crypto?.randomUUID)throw new Error('Contexto seguro necessário.');
 return crypto.randomUUID();
}
export function OperationForm<T extends Operation>({client,path,title,description,makeBody,ready=true,onDone}:{client:Client;path:string;title:string;description:string;makeBody:(reason:string,operationId:string)=>T;ready?:boolean;onDone:()=>void}){
 const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState('');
 const [frozen,setFrozen]=useState<T|null>(null);
 const pending=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(pending.current||!confirmed||(!frozen&&(!ready||reason.trim().length<10)))return;
  pending.current=true;setBusy(true);setError('');setResult('');
  try{
   const body=frozen??makeBody(reason.trim(),newId());setFrozen(body);
   const reply=await client<Result>(path,{method:'POST',body});
   if(reply.id!==body.operationId||!['applied','rejected'].includes(reply.state))throw new Error('Unconfirmed outcome');
   setResult(reply.state==='applied'?'Operação registrada e aplicada.':'Operação rejeitada pelo servidor.');
   setFrozen(null);setReason('');setConfirmed(false);onDone();
  }catch(e){
   setError(errorText(e)+(uncertain(e)?' Resultado incerto. Repita a mesma operação, não crie outra.':' Consulte o histórico antes de iniciar outra operação.'));
   // Keep the payload even on a definite error; the ledger can contain a rejected intent.
   setConfirmed(false);
  }finally{pending.current=false;setBusy(false);}
 }
 return <form className="review operation" onSubmit={submit}><h3>{title}</h3><p className="muted">{description}</p>{frozen&&<p className="notice">Operação: {frozen.operationId}. Os dados do envio foram congelados para repetição segura.</p>}<label>Justificativa<textarea required minLength={10} maxLength={1000} rows={3} disabled={busy||!!frozen} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label><label className="check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo o alvo, a justificativa e o efeito desta operação.</label>{error&&<p role="alert" className="error">{error}</p>}{result&&<p role="status" className="notice">{result}</p>}<button className="primary" disabled={busy||!confirmed||(!frozen&&(!ready||reason.trim().length<10))}>{busy?'Registrando…':frozen?'Repetir mesma operação':'Confirmar operação'}</button>{frozen&&!busy&&<button type="button" className="secondary" onClick={()=>{setFrozen(null);setConfirmed(false);setReason('');setError('');setResult('Confira o histórico antes de iniciar outra operação.');onDone();}}>Encerrar tentativa e consultar histórico</button>}</form>;
}
export function ProfilePenalty({client,onDone}:{client:Client;onDone:()=>void}){
 const [id,setId]=useState(''),[target,setTarget]=useState<ProfileTarget|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 async function lookup(e:React.FormEvent){
  e.preventDefault();if(pending.current||!uuid.test(id.trim()))return;
  pending.current=true;setBusy(true);setError('');setTarget(null);
  try{const p=await client<ProfileTarget>('/profiles/'+encodeURIComponent(id.trim().toLowerCase()));setTarget(p);}
  catch(e){setError(errorText(e));}finally{pending.current=false;setBusy(false);}
 }
 return <article className="record"><h3>Consultar perfil e aplicar penalidade</h3><p className="muted">Use o identificador exato do perfil. Outros perfis da conta e dados pessoais não são exibidos.</p><form onSubmit={lookup}><label>ID do perfil<input required maxLength={36} value={id} disabled={busy||!!target} onChange={e=>setId(e.target.value)}/></label><button className="secondary" disabled={busy||!!target||!uuid.test(id.trim())}>{busy?'Consultando…':'Consultar'}</button></form>{error&&<p role="alert" className="error">{error}</p>}{target&&<><p><strong>{target.displayName??'Perfil excluído'}</strong> · {target.profileId}</p><p>Conta: {target.suspended?'Suspensa':'Não suspensa'} · Maioridade: {target.ageVerified?'Verificada':'Não verificada'}</p><OperationForm<PenaltyBody> key={target.profileId+String(target.suspended)} client={client} path="/penalties" title={target.suspended?'Restabelecer conta':'Suspender conta'} description={target.suspended?'Permite novo login, mas não recupera sessões antigas.':'Revoga as sessões da conta inteira, incluindo outros perfis.'} makeBody={(reason,operationId)=>({operationId,reason,targetProfileId:target.profileId,action:target.suspended?'reinstate':'suspend'})} onDone={()=>{setTarget(null);onDone();}}/><button type="button" className="secondary" onClick={()=>{if(window.confirm('Se houve envio, consulte o histórico de penalidades antes de criar outra operação. Fechar consulta?'))setTarget(null);}}>Fechar consulta</button></>}</article>;
}
export function RemoveReport({client,reportId,onDone}:{client:Client;reportId:string;onDone:()=>void}){
 return <OperationForm<RemovalBody> client={client} path="/removals" title="Retirar conteúdo" description="Retira a publicação vinculada à denúncia encaminhada. Não suspende a conta nem elimina o arquivo físico." makeBody={(reason,operationId)=>({operationId,reason,reportId})} onDone={onDone}/>;
}
export function RetryOperation({client,record,kind,onDone}:{client:Client;record:Penalty|Removal;kind:'penalties'|'removals';onDone:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');const pending=useRef(false);
 async function retry(){
  if(pending.current||!window.confirm('Repetir exatamente a operação pendente '+record.id+'?'))return;
  pending.current=true;setBusy(true);setError('');
  const body='targetProfileId' in record?{operationId:record.id,targetProfileId:record.targetProfileId,action:record.action,reason:record.reason}:{operationId:record.id,reportId:record.reportId,reason:record.reason};
  try{const result=await client<Result>('/'+kind,{method:'POST',body});if(result.id!==record.id||!['applied','rejected'].includes(result.state))throw new Error();onDone();}
  catch(e){setError(errorText(e)+' Atualize o histórico para confirmar o estado.');}finally{pending.current=false;setBusy(false);}
 }
 return <><button className="secondary" disabled={busy} onClick={retry}>{busy?'Repetindo…':'Repetir operação pendente'}</button>{error&&<p className="error" role="alert">{error}</p>}</>;
}
export function CreateAdministrator({client,onDone}:{client:Client;onDone:()=>void}){
 const [name,setName]=useState(''),[password,setPassword]=useState(''),[role,setRole]=useState<'moderator'|'auditor'>('moderator'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false);
 const pending=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(pending.current||!confirmed)return;pending.current=true;setBusy(true);setError('');
  try{await client<Administrator>('/administrators',{method:'POST',body:{username:name.trim(),password,role}});setName('');onDone();}
  catch(e){setError(errorText(e)+' Consulte a equipe antes de repetir.');}finally{setPassword('');setConfirmed(false);pending.current=false;setBusy(false);}
 }
 return <article className="record"><h3>Novo administrador</h3><form onSubmit={submit}><label>Usuário<input required minLength={3} maxLength={64} pattern="[a-zA-Z0-9_.-]{3,64}" value={name} disabled={busy} onChange={e=>{setName(e.target.value);setConfirmed(false);}}/></label><label>Senha inicial<input type="password" autoComplete="new-password" minLength={16} maxLength={128} required disabled={busy} value={password} onChange={e=>{setPassword(e.target.value);setConfirmed(false);}}/></label><label>Cargo<select value={role} disabled={busy} onChange={e=>{setRole(e.target.value as typeof role);setConfirmed(false);}}><option value="moderator">Moderador</option><option value="auditor">Auditor</option></select></label><label className="check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo a criação desta conta administrativa.</label>{error&&<p role="alert" className="error">{error}</p>}<button className="primary" disabled={busy||!confirmed}>Criar administrador</button></form></article>;
}
export function DisableAdministrator({client,record,onDone}:{client:Client;record:Administrator;onDone:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');const pending=useRef(false);
 async function disable(){
  if(pending.current||record.role==='owner'||record.disabledAt||!window.confirm('Desativar '+record.username+' e revogar suas sessões?'))return;
  pending.current=true;setBusy(true);setError('');
  try{await client('/administrators/'+encodeURIComponent(record.id)+'/disable',{method:'PUT'});onDone();}
  catch(e){setError(errorText(e)+' Atualize a lista antes de repetir.');}finally{pending.current=false;setBusy(false);}
 }
 if(record.role==='owner'||record.disabledAt)return null;
 return <><button className="secondary" disabled={busy} onClick={disable}>Desativar administrador</button>{error&&<p role="alert" className="error">{error}</p>}</>;
}
