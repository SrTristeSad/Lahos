import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import {request,ApiError,pagePath} from './api';
import type {Session,Role,Page,Report,ReportState,Penalty,Removal,Audit,Administrator} from './api';
import {ProfilePenalty,RemoveReport,RetryOperation,CreateAdministrator,DisableAdministrator} from './operations';
import {Infrastructure} from './infrastructure';
import './style.css';
type View='reports'|'penalties'|'removals'|'audit'|'administrators'|'infrastructure';
const labels:Record<View,string>={reports:'Denúncias',penalties:'Penalidades',removals:'Retiradas',audit:'Auditoria',administrators:'Administradores',infrastructure:'Infraestrutura'};
const roles:Record<Role,string>={owner:'Proprietário',moderator:'Moderador',auditor:'Auditor'};
const states:Record<ReportState,string>={open:'Abertas',dismissed:'Arquivadas',escalated:'Encaminhadas'};
const categories:Record<string,string>={spam:'Spam',harassment:'Assédio',illegal:'Conteúdo ilegal',nonconsensual:'Não consensual',underage:'Envolvimento de menores',other:'Outro'};
const targets:Record<string,string>={profile:'Perfil',post:'Publicação',post_comment:'Comentário',channel:'Canal',channel_entry:'Publicação de canal',channel_comment:'Comentário de canal',group_message:'Mensagem de grupo'};
const operationStates:Record<string,string>={pending:'Pendente',applied:'Aplicada',rejected:'Rejeitada'};
const date=(value:string|null)=>value?new Date(value).toLocaleString('pt-BR'):'—';
const errorText=(e:unknown)=>e instanceof ApiError?e.message:'Não foi possível completar a operação.';
function allowedViews(role:Role):View[]{return role==='owner'?['reports','penalties','removals','audit','administrators','infrastructure']:role==='auditor'?['reports','penalties','removals','audit','infrastructure']:['reports'];}
function App(){
 const [session,setSession]=useState<Session|null>(null);
 const [notice,setNotice]=useState('');
 const end=useCallback((message='Sessão encerrada.')=>{setSession(null);setNotice(message);},[]);
 useEffect(()=>{
  if(!session)return;
  const id=window.setTimeout(()=>end('Sessão expirada. Entre novamente.'),Math.max(0,session.expiresIn*1000));
  const clear=()=>end('Entre novamente para continuar.');
  window.addEventListener('pagehide',clear);
  return ()=>{clearTimeout(id);window.removeEventListener('pagehide',clear);};
 },[session,end]);
 return session?<Workspace key={session.accessToken} session={session} end={end}/>:<Login notice={notice} onLogin={value=>{setNotice('');setSession(value);}}/>;
}
function Login({notice,onLogin}:{notice:string;onLogin:(s:Session)=>void}){
 const [user,setUser]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const submitting=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError('');
  try{const result=await request<Session>('/auth/login',{method:'POST',body:{username:user,password}});if(!/^admin_[a-f0-9]{64}$/.test(result.accessToken)||!['owner','moderator','auditor'].includes(result.administrator?.role)||!Number.isFinite(result.expiresIn)||result.expiresIn<=0||result.expiresIn>7200)throw new Error('Invalid session');onLogin(result);}
  catch(e){setError(errorText(e));}finally{setPassword('');setBusy(false);submitting.current=false;}
 }
 return <main className="login"><section className="login-card"><Brand/><p className="eyebrow">ACESSO RESTRITO</p><h1>Administração</h1><p className="muted">Entre com sua conta administrativa independente.</p>{notice&&<p role="status" className="notice">{notice}</p>}{error&&<p role="alert" className="error">{error}</p>}<form onSubmit={submit}><label>Usuário<input autoComplete="username" required maxLength={64} value={user} onChange={e=>setUser(e.target.value)}/></label><label>Senha<input type="password" autoComplete="current-password" required minLength={16} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy}>{busy?'Entrando…':'Entrar'}</button></form><footer>Ambiente local • uso administrativo</footer></section></main>;
}
function Brand(){return <div className="brand"><span className="brand-mark" aria-hidden="true">L</span><span>lahos <small>ADMIN</small></span></div>;}
type Client=<T>(path:string,opts?:{method?:'GET'|'POST'|'PUT';body?:unknown;signal?:AbortSignal})=>Promise<T>;
function Workspace({session,end}:{session:Session;end:(m?:string)=>void}){
 const [view,setView]=useState<View>('reports'),[leaving,setLeaving]=useState(false),[historyVersion,setHistoryVersion]=useState(0);
 const refreshHistory=()=>setHistoryVersion(v=>v+1);
 const {administrator,accessToken}=session;
 const client:Client=useCallback(async<T,>(path:string,opts={})=>{
  try{return await request<T>(path,{...opts,token:accessToken});}
  catch(e){if(e instanceof ApiError&&e.status===401)end('Sessão inválida ou revogada. Entre novamente.');throw e;}
 },[accessToken,end]);
 useEffect(()=>{
  const controller=new AbortController();
  void client<Administrator>('/me',{signal:controller.signal}).catch(()=>{});
  return ()=>controller.abort();
 },[client]);
 async function logout(){if(leaving)return;setLeaving(true);try{await client('/auth/logout',{method:'POST'});end();}catch{end('Sessão local encerrada; não foi possível confirmar a revogação no servidor.');}}
 return <div className="shell"><aside><Brand/><nav aria-label="Administração">{allowedViews(administrator.role).map(v=><button key={v} className={view===v?'nav active':'nav'} aria-current={view===v?'page':undefined} onClick={()=>setView(v)}>{labels[v]}</button>)}</nav><div className="account"><strong>{administrator.username}</strong><span>{roles[administrator.role]}</span><button className="secondary" disabled={leaving} onClick={logout}>Sair</button></div></aside><main className="workspace"><header><div><p className="eyebrow">CENTRAL ADMINISTRATIVA</p><h1>{labels[view]}</h1></div><span className="local">Acesso local</span></header><section key={view}>{view==='infrastructure'?<Infrastructure client={client}/>:view==='reports'?<Reports client={client} role={administrator.role}/>:view==='penalties'?<>{administrator.role==='owner'&&<ProfilePenalty client={client} onDone={refreshHistory}/>}<History<Penalty> key={historyVersion} client={client} path="/penalties" render={p=><><h3>{p.action==='suspend'?'Suspensão':'Restabelecimento'} · {operationStates[p.state]??p.state}</h3><p>{p.reason}</p><Details rows={[['Perfil',p.targetProfileId],['Operação',p.id],['Administrador',p.administratorId],['Registro',date(p.createdAt)],['Conclusão',date(p.completedAt)]]}/>{administrator.role==='owner'&&p.state==='pending'&&p.administratorId===administrator.id&&<RetryOperation client={client} record={p} kind="penalties" onDone={refreshHistory}/>}</>}/></>:view==='removals'?<History<Removal> key={historyVersion} client={client} path="/removals" render={p=><><h3>{targets[p.targetType]??p.targetType} · {operationStates[p.state]??p.state}</h3><p>{p.reason}</p><Details rows={[['Alvo',p.targetId],['Denúncia',p.reportId],['Operação',p.id],['Administrador',p.administratorId],['Registro',date(p.createdAt)],['Conclusão',date(p.completedAt)]]}/>{administrator.role==='owner'&&p.state==='pending'&&p.administratorId===administrator.id&&<RetryOperation client={client} record={p} kind="removals" onDone={refreshHistory}/>}</>}/>:view==='audit'?<History<Audit> client={client} path="/audit" render={p=><><h3>{p.action}</h3><Details rows={[['Administrador',p.administratorId],['Alvo',p.targetId??'—'],['Registro',date(p.createdAt)]]}/></>}/>:<><CreateAdministrator client={client} onDone={refreshHistory}/><History<Administrator> key={historyVersion} client={client} path="/administrators" render={p=><><h3>{p.username} · {roles[p.role]}</h3><Details rows={[['ID',p.id],['Criado em',date(p.createdAt)],['Estado',p.disabledAt?'Desativado':'Ativo']]}/><DisableAdministrator client={client} record={p} onDone={refreshHistory}/></>}/></>}</section></main></div>;
}
function Details({rows}:{rows:[string,string][]}){return <dl className="details">{rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;}
function usePage<T extends {id:string}>(client:Client,path:string,state?:ReportState){
 const [items,setItems]=useState<T[]>([]),[next,setNext]=useState<string|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const active=useRef<AbortController|null>(null);
 const load=useCallback(async(cursor?:string|null)=>{
  active.current?.abort();const controller=new AbortController();active.current=controller;setBusy(true);setError('');
  try{const result=await client<Page<T>>(pagePath(path,cursor,state),{signal:controller.signal});if(controller.signal.aborted)return;if(!Array.isArray(result.items))throw new Error('Invalid page');setItems(old=>cursor?[...old,...result.items.filter(x=>!old.some(y=>y.id===x.id))]:result.items);setNext(result.nextCursor??null);}
  catch(e){if(!controller.signal.aborted)setError(errorText(e));}
  finally{if(!controller.signal.aborted)setBusy(false);}
 },[client,path,state]);
 useEffect(()=>{setItems([]);setNext(null);void load();return()=>active.current?.abort();},[load,revision]);
 return {items,next,error,busy,more:()=>{if(!busy&&next)void load(next);},refresh:()=>setRevision(v=>v+1)};
}
function History<T extends {id:string}>({client,path,render}:{client:Client;path:string;render:(p:T)=>React.ReactNode}){
 const data=usePage<T>(client,path);
 return <><div className="toolbar"><p className="muted">Registros retornados pela API · somente consulta</p><button className="secondary" disabled={data.busy} onClick={data.refresh}>Atualizar</button></div>{data.error&&<p role="alert" className="error">{data.error}</p>}{data.busy&&<p role="status">Carregando…</p>}{!data.busy&&!data.error&&!data.items.length&&<p className="empty">Nenhum registro encontrado.</p>}<div className="records">{data.items.map(p=><article key={p.id} className="record">{render(p)}</article>)}</div>{data.next&&<button className="secondary more" disabled={data.busy} onClick={data.more}>Carregar mais</button>}</>;
}
function Reports({client,role}:{client:Client;role:Role}){
 const [state,setState]=useState<ReportState>(role==='auditor'?'escalated':'open');
 const tabs:ReportState[]=role==='auditor'?['escalated','dismissed']:['open','escalated','dismissed'];
 return <><div className="tabs" aria-label="Estado das denúncias">{tabs.map(tab=><button key={tab} className={state===tab?'selected':''} aria-pressed={state===tab} onClick={()=>setState(tab)}>{states[tab]}</button>)}</div><ReportList key={state} client={client} state={state} role={role}/></>;
}
function ReportList({client,state,role}:{client:Client;state:ReportState;role:Role}){
 const data=usePage<Report>(client,'/reports',state);
 return <><div className="toolbar"><p className="muted">A denúncia não aplica uma penalidade automaticamente.</p><button className="secondary" disabled={data.busy} onClick={data.refresh}>Atualizar</button></div>{data.error&&<p role="alert" className="error">{data.error}</p>}{data.busy&&<p role="status">Carregando…</p>}{!data.busy&&!data.error&&!data.items.length&&<p className="empty">Nenhuma denúncia nesta fila.</p>}<div className="records">{data.items.map(report=><ReportCard key={report.id} report={report} client={client} canReview={role!=='auditor'&&state==='open'} canRemove={role==='owner'&&state==='escalated'&&['post','post_comment','channel_entry','channel_comment','group_message'].includes(report.targetType)} refresh={data.refresh}/>)}</div>{data.next&&<button className="secondary more" disabled={data.busy} onClick={data.more}>Carregar mais</button>}</>;
}
function ReportCard({report,client,canReview,canRemove,refresh}:{report:Report;client:Client;canReview:boolean;canRemove:boolean;refresh:()=>void}){
 const [expanded,setExpanded]=useState(false),[note,setNote]=useState(''),[decision,setDecision]=useState<'dismissed'|'escalated'>('escalated'),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(pending.current||!confirmed||note.trim().length<10)return;
  pending.current=true;setBusy(true);setError('');
  try{await client('/reports/'+encodeURIComponent(report.id)+'/decision',{method:'POST',body:{decision,note:note.trim()}});refresh();}
  catch(e){setError(errorText(e));setConfirmed(false);}finally{pending.current=false;setBusy(false);}
 }
 return <article className="record"><div className="record-head"><div><span className="tag">{states[report.state]}</span><h3>{categories[report.category]??report.category}</h3><p className="muted">{targets[report.targetType]??report.targetType} · {date(report.createdAt)}</p></div><button className="secondary" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'Ocultar':'Ver detalhes'}</button></div>{expanded&&<div className="record-detail"><Details rows={[['Denúncia',report.id],['Alvo',report.targetId],['Contexto',report.containerId??'—'],['Revisado em',date(report.reviewedAt)],['Revisor',report.reviewerId??'—']]}/>{report.evidenceText!==undefined&&<><h4>Evidência textual</h4><p className="evidence">{report.evidenceText||'Nenhuma evidência textual disponível.'}</p><p className="muted">Registro histórico, não comprovação de violação.</p></>}{report.decisionNote&&<p>Justificativa: {report.decisionNote}</p>}{canReview&&<form className="review" onSubmit={submit}><label>Decisão<select value={decision} disabled={busy} onChange={e=>{setDecision(e.target.value as typeof decision);setConfirmed(false);}}><option value="escalated">Encaminhar para avaliação do proprietário</option><option value="dismissed">Arquivar denúncia</option></select></label><label>Justificativa<textarea required minLength={10} maxLength={1000} rows={3} value={note} disabled={busy} onChange={e=>{setNote(e.target.value);setConfirmed(false);}}/></label><label className="check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo esta decisão. Ela não remove conteúdo nem suspende contas.</label>{error&&<p role="alert" className="error">{error}</p>}<button className="primary" disabled={busy||!confirmed||note.trim().length<10}>{busy?'Registrando…':'Registrar decisão'}</button></form>}{canRemove&&<RemoveReport client={client} reportId={report.id} onDone={refresh}/>}</div>}</article>;
}
createRoot(document.getElementById('root')!).render(<App/>);
