import 'fake-indexeddb/auto';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {openDB} from 'idb';
import AssuranceDocumentHistory,{groupSummaries} from './AssuranceDocumentHistory';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord} from '../code-architecture-storage/chunkedRecord';
import {loadAssuranceSummary} from './assuranceSummary';

global.IS_REACT_ACT_ENVIRONMENT=true;
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
const scope='cba:history:sample',source='history-source';
const openObservations=()=>openDB('history-test-observations',1,{upgrade(db){
  db.createObjectStore('observations',{keyPath:'id'}).createIndex('source','source');
  db.createObjectStore('changes');
}});
test('links open their own completed version, including a no-change update, without restoring it',async()=>{
  const db=await openCbaIndexedDB(),obs=await openObservations();
  const write=(suffix,value)=>putRawRecord(db,STORE,scope+':assurance:'+suffix,value);
  try{
    await write('original-source-checkpoint',{summary:{rowCount:1}});
    await write('sequence',6);
    const base='a'.repeat(40),first='b'.repeat(40),last='c'.repeat(40);
    for(const [id,baselineSha,targetSha,files] of [[4,base,first,1],[6,first,last,0]]){
      const automatic={baselineSha,targetSha,files,completedAt:'2026-01-01T00:00:00Z'};
      const summary={id,kind:'Automatic update',automatic};
      const metadata={automaticAssurance:automatic,assuranceBaselineSha:targetSha,assuranceUpdate:files?
        {baselineSha,targetSha,synchronized:true,pendingImpactCount:0}:null};
      await write('version:'+id+':summary',summary);
      await write('version:'+id,{summary,metadata});
      await write('version:'+(id-1)+':summary',{kind:'Before baseline update',id:id-1});
      await obs.put('observations',{id,source,baselineSha,targetSha,total:files});
      if(files)await obs.put('changes',[{path:'src/initial.js',kind:'added'}],[id,0]);
      await putRawRecord(db,STORE,scope+':metadata',metadata);
    }
    await write('version:1:summary',{kind:'Before merge',id:1});
    await write('version:2:summary',{kind:'Merged',automatic:true,id:2,file:'src/initial.js',targetSha:first,operations:{added:1}});
    await write('version:2',{metadata:{assuranceUpdate:{baselineSha:base,targetSha:first,reviewReason:'Initial capability'}}});
  }finally{db.close();obs.close();}
  const host=document.createElement('div'),root=createRoot(host);
  document.body.appendChild(host);
  const proto=Object.getPrototypeOf(document.createElement('dialog'));
  const original={showModal:proto.showModal,close:proto.close};
  proto.showModal=function(){this.setAttribute('open','');};
  proto.close=function(){this.removeAttribute('open');};
  const wait=async condition=>{
    for(let i=0;i<100;i++){
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
      if(condition())return;
    }
    throw Error(host.textContent);
  };
  const links=()=>[...host.querySelectorAll('li a')];
  try{
    act(()=>root.render(<AssuranceDocumentHistory {...{scope,source,openObservations,generation:6}}/>));
    await wait(()=>links().length===2);
    expect(links().map(link=>link.hash)).toEqual(['#assurance-summary-v6','#assurance-summary-v4']);
    act(()=>links()[1].click());
    await wait(()=>host.textContent.includes('Initial capability'));
    expect(host.textContent).toContain('Completed update · Version 4');
    const reader=host.querySelector('dialog[open]');
    expect(document.activeElement).toBe(reader.querySelector('[role="region"]'));
    const toggle=reader.querySelector('nav button');
    const list=reader.querySelector('#as-contents-list');
    expect(list.textContent).toContain('Change Overview');
    const pane=reader.querySelector('[role="region"]');
    const deleted=[...list.children].find(button=>button.textContent==='Deleted');
    // Simulate the browser clamping a jump near the end of a short document.
    let scroll=0;
    Object.defineProperty(pane,'scrollTop',{get:()=>scroll,set:value=>{scroll=Math.min(80,value);}});
    const heading=[...pane.querySelectorAll('h4')].find(node=>node.textContent==='Deleted');
    heading.getBoundingClientRect=()=>({top:300});
    act(()=>deleted.click());
    expect(scroll).toBe(80);
    act(()=>pane.dispatchEvent(new Event('scroll')));
    expect(deleted.getAttribute('aria-current')).toBe('location');
    scroll=0;
    act(()=>pane.dispatchEvent(new Event('scroll')));
    expect(deleted.hasAttribute('aria-current')).toBe(false);
    act(()=>list.lastElementChild.click());
    expect(reader.querySelector('summary[data-reader-heading]').parentElement.open).toBe(true);
    scroll=80;
    act(()=>reader.querySelector('.as-document header button').click());
    await wait(()=>host.textContent.includes('Initial capability'));
    expect(scroll).toBe(0);
    expect(list.firstElementChild.getAttribute('aria-current')).toBe('location');
    act(()=>toggle.click());
    expect(list.hidden).toBe(true);
    act(()=>toggle.click());
    act(()=>list.firstElementChild.click());
    expect(document.activeElement.textContent).toBe('Change Overview');
    act(()=>reader.querySelector('.as-secondary').click());
    expect(document.activeElement).toBe(links()[1]);
    expect(host.textContent).not.toContain('Change Overview');
    act(()=>links()[0].click());
    await wait(()=>host.textContent.includes('Completed update · Version 6'));
    expect(host.textContent).not.toContain('Initial capability');
    expect(host.textContent).toContain('no file changes');
    act(()=>host.querySelector('dialog').dispatchEvent(new Event('cancel',{cancelable:true})));
    expect(host.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(links()[0]);
    await expect(loadAssuranceSummary({scope,source,openObservations,versionId:2})).rejects.toThrow('unavailable');
    expect((await loadAssuranceSummary({scope,source,openObservations})).sequence).toBe(6);
  }finally{act(()=>root.unmount());host.remove();Object.assign(proto,original);}
});

test('groups by local completion date with Monday weeks that cross years',()=>{
  const documents=['2023-12-31T23:59:59','2024-01-01T00:00:00','2024-12-31T23:59:59','2025-01-01T00:00:00','2025-01-01T12:00:00','2025-01-05T18:00:00','2025-01-06T00:00:00']
    .map((completedAt,id)=>({id,automatic:{completedAt}}));
  const ids=period=>groupSummaries(documents,period).map(group=>group.items.map(item=>item.id));
  expect(ids('Day')).toEqual([[6],[5],[4,3],[2],[1],[0]]);
  expect(ids('Week')).toEqual([[6],[5,4,3,2],[1],[0]]);
  expect(ids('Month')).toEqual([[6,5,4,3],[2],[1],[0]]);
  expect(ids('Year')).toEqual([[6,5,4,3],[2,1],[0]]);
});

test('falls back to creation time and keeps undated documents accessible',()=>{
  const docs=[{id:1,automatic:{}},{id:2,createdAt:'2025-02-02T12:00:00',automatic:{completedAt:'invalid'}}];
  const groups=groupSummaries(docs,'Month');
  expect(groups[0].items[0].id).toBe(2);
  expect(groups[1].label).toBe('Date unavailable');
});
