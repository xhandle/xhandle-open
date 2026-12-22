import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,FileText} from 'lucide-react';
import {listSourceVersions} from './sourceVersions';
import AssuranceSummary from './AssuranceSummaryPanel';

const periods=['Day','Week','Month','Year'];
const timestamp=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const day=new Intl.DateTimeFormat(undefined,{dateStyle:'medium'});
const month=new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'});

export function groupSummaries(documents,period){
  const groups=new Map();
  for(const item of documents){
    let date=new Date(item.automatic.completedAt||item.createdAt);
    if(!Number.isFinite(date.getTime())&&item.createdAt)date=new Date(item.createdAt);
    // Use local calendar boundaries so daylight saving changes don't move a day.
    const start=new Date(date.getFullYear(),date.getMonth(),date.getDate());
    if(period==='Year')start.setMonth(0,1);
    if(period==='Month')start.setDate(1);
    if(period==='Week')start.setDate(start.getDate()-(start.getDay()+6)%7);
    const key=Number.isFinite(start.getTime())?start.getTime():-Infinity;
    if(!groups.has(key)){
      let label='Date unavailable';
      if(Number.isFinite(key)){
        if(period==='Week'){
          const end=new Date(start);
          end.setDate(end.getDate()+6);
          label=day.formatRange(start,end);
        }else if(period==='Month')label=month.format(start);
        else if(period==='Year')label=String(start.getFullYear());
        else label=day.format(start);
      }
      groups.set(key,{key,label,items:[]});
    }
    groups.get(key).items.push({...item,date});
  }
  for(const group of groups.values())group.items.sort((a,b)=>b.date-a.date||b.id-a.id);
  return [...groups.values()].sort((a,b)=>b.key-a.key);
}

function Period({group,initial,selected,openDocument}){
  const [expanded,setExpanded]=useState(initial);
  const [limit,setLimit]=useState(20);
  return <details className="as-period" open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{group.label}<small>{group.items.length} {group.items.length===1?'summary':'summaries'}</small></summary>
    {expanded&&<>
    <ul>{group.items.slice(0,limit).map(({id,date,automatic})=>{
      return <li key={id}>
        <a href={'#assurance-summary-v'+id} aria-current={selected===id?'page':undefined}
          onClick={event=>{
            event.preventDefault();
            openDocument(id,event.currentTarget);
          }}>
          <FileText size={17} aria-hidden="true"/>
          <span>Version {id} · {Number.isFinite(date.getTime())?timestamp.format(date):'Date unavailable'}</span>
          <small>{automatic.baselineSha?.slice(0,8)} → {automatic.targetSha.slice(0,8)}</small>
        </a>
      </li>;
    })}</ul>
      {group.items.length>limit&&<button className="as-secondary" onClick={()=>setLimit(n=>n+20)}>Show more summaries</button>}
    </>}
  </details>;
}

export default function AssuranceDocumentHistory({scope,generation,...props}){
  const [documents,setDocuments]=useState([]);
  const [period,setPeriod]=useState('Month');
  const [visible,setVisible]=useState(12);
  const groups=useMemo(()=>groupSummaries(documents,period),[documents,period]);
  const [selected,setSelected]=useState(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const viewer=useRef(null),previous=useRef(null);
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');
    (async()=>{
      const results=[];
      let before=Infinity;
      while(active){
        const page=await listSourceVersions(scope,before,100);
        if(!page.length)break;
        for(const item of page){
          if(!item)throw Error('Saved version history is incomplete.');
          if(item.kind==='Automatic update'&&item.automatic?.targetSha)results.push({id:item.id,createdAt:item.createdAt,automatic:{completedAt:item.automatic.completedAt,baselineSha:item.automatic.baselineSha,targetSha:item.automatic.targetSha}});
        }
        before=page.at(-1).id;
        if(!before||page.length<100)break;
      }
      if(active)setDocuments(results);
    })().catch(e=>active&&setError(e.message)).finally(()=>active&&setLoading(false));
    return ()=>{active=false;};
  },[scope,generation]);
  useLayoutEffect(()=>{
    if(!selected)return;
    const dialog=viewer.current,link=previous.current;
    dialog.showModal();
    dialog.querySelector('.as-reader-body').focus({preventScroll:true});
    return ()=>{
      dialog.close();
      link?.focus({preventScroll:true});
    };
  },[selected]);
  return <section className="as-document-history" aria-label="Assurance documents">
    <header><h3>Assurance summaries</h3>
      {!!documents.length&&<div role="group" aria-label="Group summaries by">
        {periods.map(value=><button key={value} aria-pressed={period===value} onClick={()=>{
          if(period===value)return;
          previous.current=null;setSelected(null);setPeriod(value);setVisible(12);
        }}>{value}</button>)}
      </div>}
    </header>
    {loading&&<p role="status">Reading saved updates…</p>}
    {error&&<p role="alert">{error}</p>}
    {!loading&&!error&&!documents.length&&<p>Completed automatic updates will appear here.</p>}
    {groups.slice(0,visible).map((group,index)=><Period key={period+group.key} group={group} initial={index===0}
      selected={selected} openDocument={(id,link)=>{
        previous.current=link;
        setSelected(id);
      }}/>)}
    {groups.length>visible&&<button className="as-secondary" onClick={()=>setVisible(n=>n+12)}>Show older {period.toLowerCase()}s</button>}
    {selected&&<dialog ref={viewer} className="as-reader" id={'assurance-summary-v'+selected}
      aria-label={'Assurance summary, version '+selected}
      onCancel={event=>{event.preventDefault();setSelected(null);}}>
      <header>
        <button className="as-secondary" onClick={()=>setSelected(null)}>
          <ArrowLeft size={16} aria-hidden="true"/> Back to summaries
        </button>
        <strong>Version {selected}</strong>
      </header>
      <AssuranceSummary {...props} scope={scope} versionId={selected}/>
    </dialog>}
  </section>;
}
