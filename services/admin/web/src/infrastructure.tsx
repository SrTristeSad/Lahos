import React,{useEffect,useState} from 'react';
import {ApiError} from './api';
import type {Client} from './api';
type Numeric=number|null;
type Metrics=Record<string,Numeric>;
type Snapshot={
 collectedAt:string;ageSeconds:number;stale:boolean;maintenance:boolean;release:string|null;
 host:{cpuPercent:Numeric;logicalCPUs:Numeric;memory:Metrics|null;disks:Record<string,Metrics|null>};
 services:Record<string,{activeState:string;restarts:Numeric;memoryBytes:Numeric;api:{ok:boolean;latencyMs:Numeric}|null}>;
 postgres:{maxConnections:Numeric;totalConnections:Numeric;databases:Record<string,Metrics|null>}|null;
 queues:Record<string,Metrics|null>;alerts:{code:string;resource:string;level:string}[];
 backups:{items:{name:string;createdAt:string}[];truncated:boolean}|null;
};
const fmt=(v:Numeric|undefined)=>v==null?'—':v.toLocaleString('pt-BR');
const bytes=(v:Numeric|undefined)=>v==null?'—':(v/1048576).toLocaleString('pt-BR',{maximumFractionDigits:1})+' MiB';
const date=(v:string)=>new Date(v).toLocaleString('pt-BR');
const queueLabels:Record<string,string>={media:'Processamento de mídia',messenger:'Notificações',trust:'Denúncias'};
const metricLabels:Record<string,string>={queued:'Na fila',processing:'Processando',ready:'Processadas não bloqueadas',failed:'Falhas',blocked:'Em quarentena / bloqueadas',restricted:'Classificação restrita',pendingClassification:'Classificação pendente',oldestQueuedSeconds:'Espera mais antiga (s)',oldestProcessingSeconds:'Processamento mais antigo (s)',pending:'Pendentes',due:'Prontas para envio',retried:'Com novas tentativas',oldestSeconds:'Mais antiga (s)',open:'Abertas',escalated:'Encaminhadas',oldestOpenSeconds:'Aberta mais antiga (s)'};
const stateLabels:Record<string,string>={active:'Ativo',inactive:'Parado',failed:'Falha',activating:'Iniciando',deactivating:'Parando',unknown:'Desconhecido'};
const alertLabels:Record<string,string>={cpu_unavailable:'CPU indisponível',cpu_high_sample:'CPU elevada na amostra',memory_unavailable:'Memória indisponível',memory_high:'Memória elevada',disk_unavailable:'Disco indisponível',disk_critical:'Disco crítico',disk_high:'Disco elevado',unit_not_active:'Serviço não está ativo',api_unavailable:'API indisponível',postgres_metrics_unavailable:'Métricas PostgreSQL indisponíveis',connections_high:'Conexões elevadas',database_missing:'Banco ausente',queue_metrics_unavailable:'Fila indisponível',media_queue_old:'Mídia aguardando processamento',media_processing_old:'Processamento demorado',notification_queue_old:'Notificações atrasadas',maintenance_marker:'Manutenção incompleta'};
function Gauge({label,value,detail}:{label:string;value:Numeric;detail?:string}){
 return <article className="record metric"><p className="muted">{label}</p><strong>{value==null?'—':fmt(value)+'%'}</strong>{value!=null&&<progress max={100} value={value} aria-label={label}/>}<p className="muted">{detail??(value==null?'Indisponível':'Última coleta')}</p></article>;
}
export function Infrastructure({client}:{client:Client}){
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[revision,setRevision]=useState(0),[clock,setClock]=useState(Date.now());
 useEffect(()=>{
  let stopped=false;let timer:number|undefined;let controller:AbortController;
  async function load(){
   controller=new AbortController();setBusy(true);
   try{const result=await client<Snapshot>('/infrastructure',{signal:controller.signal});if(!stopped){setData(result);setError('');setClock(Date.now());}}
   catch(e){if(!stopped){setError(e instanceof ApiError&&e.status===503?'Coleta indisponível. Ative o monitor no servidor.':e instanceof ApiError?e.message:'Falha na consulta.');}}
   finally{if(!stopped){setBusy(false);timer=window.setTimeout(load,60000);}}
  }
  void load();
  return()=>{stopped=true;controller?.abort();clearTimeout(timer);};
 },[client,revision]);
 useEffect(()=>{const id=window.setInterval(()=>setClock(Date.now()),10000);return()=>clearInterval(id);},[]);
 const stale=data&&(data.stale||clock-Date.parse(data.collectedAt)>180000||!!error);
 return <><div className="toolbar"><p className="muted">Somente consulta · coleta periódica local</p><button className="secondary" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Atualizar</button></div>
 {error&&<p role="alert" className="error">{error}</p>}{busy&&!data&&<p role="status">Consultando…</p>}
 {data&&<>{stale&&<p className="error" role="status">Dados desatualizados ou não confirmados. Não representam o estado atual.</p>}<p className="muted">Coleta: {date(data.collectedAt)} · Versão: {data.release??'Indisponível'}</p>
 <div className="metric-grid"><Gauge label="CPU" value={data.host.cpuPercent} detail={fmt(data.host.logicalCPUs)+' CPUs lógicas'}/><Gauge label="Memória RAM" value={data.host.memory?.usedPercent??null} detail={bytes(data.host.memory?.availableBytes)+' disponíveis'}/>{Object.entries(data.host.disks).map(([k,v])=><Gauge key={k} label={'Disco · '+({system:'Sistema',code:'Código',media:'Mídia',backup:'Backup'} as Record<string,string>)[k]} value={v?.usedPercent??null} detail={bytes(v?.availableBytes)+' disponíveis'}/>)}</div>
 <h2>Alertas da coleta</h2><div className="record">{data.alerts.length?data.alerts.map((x,i)=><p key={i}><strong>{x.level==='critical'?'Crítico':'Aviso'}</strong> · {x.resource}: {alertLabels[x.code]??x.code}</p>):<p>Nenhum alerta registrado nesta coleta.</p>}</div>
 <h2>Microsserviços</h2><div className="record table-scroll"><table><thead><tr><th>Serviço</th><th>Estado</th><th>API</th><th>RAM</th><th>Reinícios</th></tr></thead><tbody>{Object.entries(data.services).map(([k,v])=><tr key={k}><td>{k}</td><td>{stateLabels[v.activeState]??v.activeState}</td><td>{v.api===null?'—':v.api.ok?fmt(v.api.latencyMs)+' ms':'Indisponível'}</td><td>{bytes(v.memoryBytes)}</td><td>{fmt(v.restarts)}</td></tr>)}</tbody></table></div>
 <h2>PostgreSQL</h2>{data.postgres?<div className="record"><p>Conexões: {fmt(data.postgres.totalConnections)} / {fmt(data.postgres.maxConnections)}</p><div className="table-scroll"><table><thead><tr><th>Banco</th><th>Conexões</th><th>Tamanho</th></tr></thead><tbody>{Object.entries(data.postgres.databases).map(([k,v])=><tr key={k}><td>{k}</td><td>{fmt(v?.connections)}</td><td>{bytes(v?.bytes)}</td></tr>)}</tbody></table></div></div>:<p className="empty">Métricas indisponíveis.</p>}
 <h2>Filas</h2><div className="metric-grid">{Object.entries(data.queues).map(([k,v])=><article key={k} className="record"><h3>{queueLabels[k]??k}</h3>{v?Object.entries(v).map(([metric,value])=><p key={metric} className="queue-row"><span>{metricLabels[metric]??metric}</span><strong>{fmt(value)}</strong></p>):<p>Indisponível.</p>}</article>)}</div>
 <h2>Backups locais</h2><div className="record"><p className="muted">Inventário de diretórios encontrados. A integridade e a restauração não foram verificadas nesta coleta.</p>{data.backups?data.backups.items.length?data.backups.items.map(x=><p key={x.name}><strong>{date(x.createdAt)}</strong><br/><small>{x.name}</small></p>):<p>Nenhum backup encontrado.</p>:<p>Inventário indisponível.</p>}{data.backups?.truncated&&<p className="muted">Mostrando até 20 backups recentes.</p>}</div></>}
 </>;
}
