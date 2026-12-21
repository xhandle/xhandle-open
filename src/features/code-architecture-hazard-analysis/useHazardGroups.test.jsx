import 'fake-indexeddb/auto';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {IDBFactory} from 'fake-indexeddb';
import {serialize,deserialize} from 'v8';
import useHazardGroups from './useHazardGroups';
import {PAGED_HAZARD} from './hazardRowIndex';
import requestHazardRows from './requestHazardRows';
import createHazardGroupWorker from './createHazardGroupWorker';
import {deleteWorkingSets} from './hazardWorkingSetCache';
jest.mock('./requestHazardRows',()=>jest.fn());

const run={projectId:'synthetic',repoId:'repo',id:'example'};
function View({revision}){
  const state=useHazardGroups(true,{...run,[PAGED_HAZARD]:{revision,total:1,generation:'saved'}},[]);
  return <span>{state.error||state.progress||(state.data?(state.reused?'reused':'computed'):'')}</span>;
}

test('reopening saved groups validates the revision without rereading rows or starting inference',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  const old=global.indexedDB,clone=global.structuredClone;
  global.indexedDB=new IDBFactory();
  global.structuredClone=value=>deserialize(serialize(value));
  const operations=[];
  requestHazardRows.mockImplementation(async(_,options)=>{
    operations.push(options.operation);
    if(options.operation==='validate')return {valid:true};
    return {terms:[{text:'Late stop',key:'late stop',rows:[0]}],findings:[{scenario:'S1'}],scenarios:[['S1','Stop']]};
  });
  createHazardGroupWorker.mockImplementation(()=>({
    postMessage(){this.onmessage({data:{result:{groups:[[0]],method:'Example'}}});},terminate(){}
  }));
  async function open(revision){
    const host=document.createElement('div'),root=createRoot(host);
    try{
      act(()=>root.render(<View revision={revision}/>));
      for(let i=0;i<60&&!['computed','reused'].includes(host.textContent);i++){
        await act(async()=>new Promise(resolve=>setTimeout(resolve,10)));
      }
      return host.textContent;
    }finally{act(()=>root.unmount());}
  }
  try{
    expect(await open('one')).toBe('computed');
    operations.length=0;
    expect(await open('one')).toBe('reused');
    expect(operations).toEqual(['validate']);
    expect(createHazardGroupWorker).toHaveBeenCalledTimes(1);
    expect(await open('two')).toBe('computed');
    expect(createHazardGroupWorker).toHaveBeenCalledTimes(2);
    await deleteWorkingSets(new Set([run.id]));
    expect(await open('two')).toBe('computed');
  }finally{
    global.indexedDB=old;global.structuredClone=clone;
  }
});
