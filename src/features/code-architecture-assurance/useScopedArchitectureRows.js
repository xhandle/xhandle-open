import {architectureRows} from '../code-architecture-context/architectureSourceScope';
import { useCallback, useEffect, useRef, useState } from 'react';
import { immutableFunctionalRows } from '../code-architecture-context/functionalModel';
const EMPTY=Object.freeze([]),UNLOADED=Object.freeze({scope:null,rows:EMPTY,dirty:false});

// Heavy rows have one explicit owner, outside React's alternate render trees.
// Suspension retires clean snapshots and persists dirty ones before releasing.
export default function useScopedArchitectureRows(scope,{suspend=false,persist,onError=()=>{}}={}) {
  const active=useRef(scope),epoch=useRef(0),session=useRef(0),owner=useRef(UNLOADED);
  const suspended=useRef(suspend),callbacks=useRef({persist,onError});
  suspended.current=suspend;callbacks.current={persist,onError};
  const [revision,render]=useState(0);
  if(active.current!==scope){active.current=scope;epoch.current++;session.current++;owner.current=UNLOADED;}
  const ownerSession=session.current;
  const adoptRows=useCallback((next,dirty=false)=>{
    if(!scope || active.current!==scope || session.current!==ownerSession)return;
    if(suspended.current && !dirty)return;
    epoch.current++;
    const previous=owner.current.scope===scope?owner.current.rows:EMPTY;
    owner.current={scope,session:ownerSession,rows:immutableFunctionalRows(architectureRows(typeof next==='function'?next(previous):next)),dirty};
    render(value=>value+1);
  },[scope,ownerSession]);
  const setRows=useCallback(next=>adoptRows(next,true),[adoptRows]);
  const beginLoad=useCallback(()=>{const token=++epoch.current;return ()=>active.current===scope && session.current===ownerSession && epoch.current===token && !suspended.current;},[scope,ownerSession]);
  const publishRows=useCallback((destination,rows)=>{
    if(!destination || active.current!==destination)return;
    epoch.current++;
    if(suspended.current)return;
    owner.current={scope:destination,session:session.current,rows:immutableFunctionalRows(architectureRows(rows)),dirty:false};render(value=>value+1);
  },[]);
  useEffect(()=>{
    if(!suspend)return undefined;
    epoch.current++;
    let cancelled=false;const snapshot=owner.current;
    if(snapshot.scope!==scope)return undefined;
    (async()=>{
      if(snapshot.dirty){
        if(!callbacks.current.persist || await callbacks.current.persist(scope,snapshot.rows)!==true)throw new Error('Architecture changes could not be saved. Retry saving before scoped hazard analysis.');
      }
      if(!cancelled && suspended.current && owner.current===snapshot){owner.current=UNLOADED;render(value=>value+1);}
    })().catch(error=>{if(!cancelled)callbacks.current.onError(error);});
    return ()=>{cancelled=true;};
  },[scope,suspend,revision]);
  const retryRelease=useCallback(()=>render(value=>value+1),[]);
  const owned=owner.current.scope===scope && owner.current.session===ownerSession?owner.current:UNLOADED;
  return {retryRelease,publishRows,rows:owned.rows,snapshot:owned,setRows,adoptRows,beginLoad};
}
