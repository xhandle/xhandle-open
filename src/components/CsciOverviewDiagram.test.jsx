import React from 'react';
import {createRoot} from 'react-dom/client';
import {act} from 'react';
import CsciOverviewDiagram from './CsciOverviewDiagram';
let captured;
jest.mock('./LiteSummaryDiagramReactFlow',()=>function Canvas(props){captured=props;return <button onClick={()=>props.onInspectElement({type:'node',id:`n:${props.rows[0].fromFunction}`})}>Open overview node</button>;});
test('uses the shared grouped canvas with distinct CSCI identities and no fabricated isolated interfaces',()=>{
 const groups=[{key:JSON.stringify(['Subsystem A','Shared']),label:'Shared',count:3},{key:JSON.stringify(['Subsystem B','Shared']),label:'Shared',count:3},{key:JSON.stringify(['Subsystem C','Isolated']),label:'Isolated',count:1}];
 const edge={key:'link',source:groups[0].key,target:groups[1].key,count:3,examples:[]};const choose=jest.fn();
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);act(()=>root.render(<CsciOverviewDiagram groups={groups} allGroups={groups} interfaces={[edge]} choose={choose} storageKey="synthetic"/>));
 expect(captured.layoutOnly).toBe(true);
 expect(captured.rows.filter(row=>row.toFunction)).toHaveLength(1);
 expect(captured.autoCategories.categories).toHaveLength(3);
 expect(captured.nodeLabels[`n:${groups[1].key}`]).toBe('Shared');
 expect(captured.storageKey).toContain('synthetic:csci-overview:');
 act(()=>host.querySelector('button').click());expect(choose).toHaveBeenCalledWith(groups[0].key);act(()=>root.unmount());host.remove();
});
