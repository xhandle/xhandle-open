import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import ProjectHazardScopeControl from './ProjectHazardScopeControl';
global.IS_REACT_ACT_ENVIRONMENT=true;
let root,host;
const groups=Array.from({length:30},(_,i)=>({key:`c${i}`,label:`Component ${i}`,sourceLabel:'Example source',count:100}));
const button=label=>[...document.querySelectorAll('button')].find(item=>item.textContent===label);
beforeEach(()=>{localStorage.clear();host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
function render(overrides={}){const scope={id:'p',mode:'entire',selected:[],groups,sources:[{}],change:jest.fn(),reload:jest.fn(),...overrides};act(()=>root.render(<ProjectHazardScopeControl scope={scope}/>));return scope;}
test('sidebar stays compact; card/table selections apply together and are bounded',()=>{
 const scope=render();expect(document.querySelectorAll('input')).toHaveLength(0);
 act(()=>button('Choose CSCIs').click());expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);expect(document.querySelectorAll('input')).toHaveLength(12);
 act(()=>button('Selected CSCIs').click());act(()=>document.querySelector('input').click());expect(scope.change).not.toHaveBeenCalled();
 act(()=>button('Table').click());expect(document.querySelectorAll('tbody tr')).toHaveLength(12);expect(document.querySelector('input').checked).toBe(true);
 act(()=>button('Apply scope').click());expect(scope.change).toHaveBeenCalledWith('selected',['c0']);expect(document.querySelector('[role="dialog"]')).toBeNull();
});
test('Cancel discards changes and one-CSCI selection requires exactly one choice',()=>{
 const scope=render();act(()=>button('Choose CSCIs').click());act(()=>button('One CSCI').click());expect(button('Apply scope').disabled).toBe(true);
 act(()=>document.querySelector('input').click());expect(button('Apply scope').disabled).toBe(false);
 act(()=>button('Cancel').click());expect(scope.change).not.toHaveBeenCalled();
});
test('deselecting an entire-project item produces an explicit subset',()=>{
 const scope=render();act(()=>button('Choose CSCIs').click());act(()=>document.querySelector('input').click());act(()=>button('Apply scope').click());
 expect(scope.change).toHaveBeenCalledWith('selected',groups.slice(1).map(group=>group.key));
});

test('640 CSCI choices keep cards and table bounded and retain selections across pages',()=>{
 const largeGroups=Array.from({length:640},(_,index)=>({key:`synthetic-${index}`,label:`Component ${index}`,sourceLabel:'Synthetic source',count:400}));
 const scope=render({groups:largeGroups});
 act(()=>button('Choose CSCIs').click());
 expect(document.querySelectorAll('input')).toHaveLength(12);
 act(()=>button('Selected CSCIs').click());
 act(()=>document.querySelector('input').click());
 for(let page=0;page<53;page++)act(()=>button('Next').click());
 expect(document.querySelectorAll('input')).toHaveLength(4);
 act(()=>document.querySelectorAll('input')[3].click());
 act(()=>button('Table').click());expect(document.querySelectorAll('tbody tr')).toHaveLength(4);
 for(let page=0;page<53;page++)act(()=>button('Previous').click());
 expect(document.querySelectorAll('tbody tr')).toHaveLength(12);expect(document.querySelector('input').checked).toBe(true);
 act(()=>button('Apply scope').click());
 expect(scope.change).toHaveBeenCalledWith('selected',['synthetic-0','synthetic-639']);
});
