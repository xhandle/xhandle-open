import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import Picker, {assuranceSources} from './AssuranceSourcePicker';
import {QUICK_SEARCH_COLLECT} from '../../components/quickSearchUtils';

global.IS_REACT_ACT_ENVIRONMENT = true;
test('all saved projects remain discoverable, including folders, empty projects and sources missing branches', () => {
  const projects = Array.from({length:30}, (_, index) => ({id:'project-' + index,name:'Project ' + index,
    repos:[{id:'source',owner:'example',repo:'source-' + index,branch:index ? 'main' : ''}]}));
  projects.push({id:'empty',name:'Empty project',repos:[]},
    {id:'local',name:'Local project',repos:[{id:'folder',sourceType:'local',folderName:'Source folder'}]});
  const entries = assuranceSources(projects);
  expect(entries).toHaveLength(32);
  expect(entries[0].reason).toBe('');
  expect(entries.at(-1).reason).toContain('local folder');
  const host = document.createElement('div'), root = createRoot(host), select = jest.fn();
  const button = name => [...document.querySelectorAll('[role="dialog"] button')].find(item => item.textContent === name);
  try {
    act(() => root.render(<Picker projects={projects} onSelect={select} initiallyOpen/>));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('32 projects');
    const detail = {entries:[],providers:[]};
    window.dispatchEvent(new CustomEvent(QUICK_SEARCH_COLLECT,{detail}));
    expect(detail.entries).toHaveLength(32);
    act(() => detail.entries.find(item => item.label === 'Local project').activate());
    expect(dialog.textContent).toContain('Local project');
    expect(button('Open source').disabled).toBe(true);
    act(() => button('Table').click());
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(8);
    act(() => detail.entries[0].activate());
    const input = dialog.querySelector('input[placeholder="Choose the revision to monitor"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'release');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    act(() => button('Open source').click());
    expect(select.mock.calls[0][0].repo.branch).toBe('release');
    expect(projects[0].repos[0].branch).toBe('');
  } finally {act(() => root.unmount());}
});

test('catalog updates match legacy repository URLs while rejecting a changed source identity',()=>{
 const {matchesAssuranceSource}=require('./AssuranceSourcePicker');
 const repo={id:'source',owner:'example',repo:'control'};
 expect(matchesAssuranceSource({id:'source',repoUrl:'https://github.com/example/control.git'},repo)).toBe(true);
 expect(matchesAssuranceSource({id:'source',repoId:'example/control'},repo)).toBe(true);
 expect(matchesAssuranceSource({id:'source',repoId:'other/control'},repo)).toBe(false);
 expect(matchesAssuranceSource({id:'other',repoId:'example/control'},repo)).toBe(false);
 expect(matchesAssuranceSource({id:'source',sourceType:'local',repoId:'example/control'},repo)).toBe(false);
});
