import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {filterSelectableRepoFiles,fetchRepositoryContext,FileTypeSelectorModal} from './generateFunctionalDecompositionFromGitHub';
import {sourceExtensions} from '../features/code-architecture-context/sourceLanguages';
import {inspectUnit} from '../features/semantic-experiment/sourceIndex';
import ArchitectureFollowOnOptions from '../features/code-architecture-context/ArchitectureFollowOnOptions';
jest.mock('./ArchitectureReportViewer',()=>()=>null);

global.IS_REACT_ACT_ENVIRONMENT=true;
const files=['README.md','docs/intro.MD','README.markdown','examples/simple.py','tests/quick.py',
  'dist/bundle.js','vendor/ext.py','project.csproj','config.yaml','image.png','notes.txt','model.bin','analysis.ipynb',
  'src/controller.py','src/helper.mts','src/types.h','src/worker.go'].map(path=>({path}));
test('automatic source selection only sends supported implementation files to the indexer',()=>{
  const sources=filterSelectableRepoFiles([...files,{path:'link.py',entryKind:'symlink'}]);
  expect(sourceExtensions(sources)).toEqual(['.go','.h','.mts','.py']);
  for(const {path} of sources)expect(inspectUnit(path,'','sha').path).toBe(path);
  expect(filterSelectableRepoFiles([{path:'README.md'}])).toEqual([]);
});
test('Markdown never contributes README text or repository structure',async()=>{
  const readText=jest.fn();
  const result=await fetchRepositoryContext({allFiles:files,sourceProvider:{readText}});
  expect(readText).not.toHaveBeenCalled();
  expect(result.readmeText).toBe('');
  expect(JSON.stringify(result)).not.toMatch(/readme\.md|markdown|intro\.MD/i);
});
test('select all in the checklist cannot reintroduce unsupported types',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const onConfirm=jest.fn();
  try{
    await act(async()=>root.render(<FileTypeSelectorModal open files={files} onConfirm={onConfirm}/>));
    expect(host.textContent).not.toMatch(/\.csproj|\.md|\.bin|\.yaml/i);
    const buttons=[...host.querySelectorAll('button')];
    act(()=>buttons.find(b=>b.textContent.trim()==='Select all').click());
    act(()=>buttons.at(-1).click());
    expect(onConfirm.mock.calls[0][0].sort()).toEqual(['.go','.h','.mts','.py']);
  }finally{act(()=>root.unmount());}
});
test.each([
  [undefined, ['.go','.h','.mts','.py']],
  [['.py','.csproj','.js'], ['.py']],
  [['.csproj','.js'], ['.go','.h','.mts','.py']],
])('checklist restores available saved types or defaults to all for %j',async(initialExtensions,expected)=>{
  const host=document.createElement('div'),root=createRoot(host);
  const onConfirm=jest.fn();
  try{
    await act(async()=>root.render(<FileTypeSelectorModal open files={files} initialExtensions={initialExtensions} onConfirm={onConfirm}/>));
    act(()=>[...host.querySelectorAll('button')].at(-1).click());
    expect(onConfirm.mock.calls[0][0].sort()).toEqual(expected);
  }finally{act(()=>root.unmount());}
});

test('canceling and reopening the same file list discards unchecked edits',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const initialExtensions=['.py'], onConfirm=jest.fn();
  const render=open=>act(()=>root.render(<FileTypeSelectorModal open={open} files={files}
    initialExtensions={initialExtensions} onConfirm={onConfirm} onCancel={()=>{}}/>));
  const button=label=>[...host.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
  try{
    render(true);
    act(()=>button('Select none').click());
    expect(button('Include 0 types').disabled).toBe(true);
    act(()=>button('Cancel').click());
    render(false);
    render(true);
    expect(host.querySelectorAll('input:checked')).toHaveLength(1);
    act(()=>button('Include 1 type').click());
    expect(onConfirm).toHaveBeenCalledWith(['.py']);
  }finally{act(()=>root.unmount());}
});

test('the analysis kickoff offers optional follow-on stages and shows the software dependency',()=>{
  const host=document.createElement('div'),root=createRoot(host),confirm=jest.fn();
  function Kickoff() {
    const [options, setOptions]=React.useState({});
    return <FileTypeSelectorModal open files={files} onConfirm={extensions=>confirm(extensions, options)}
      analysisOptions={<ArchitectureFollowOnOptions value={options} onChange={setOptions}/>}/>;
  }
  try {
    act(()=>root.render(<Kickoff/>));
    const [safety,software,system]=host.querySelectorAll('fieldset input');
    expect([safety,software,system].every(input=>!input.checked)).toBe(true);
    act(()=>system.click());
    expect(software.checked).toBe(true);
    expect(software.disabled).toBe(true);
    expect(safety.checked).toBe(false);
    act(()=>system.click());
    expect(software.checked).toBe(false);
    act(()=>safety.click());
    act(()=>software.click());
    act(()=>[...host.querySelectorAll('button')].at(-1).click());
    expect(confirm).toHaveBeenCalledWith(expect.arrayContaining(['.py']),{safety:true,software:true,system:false});
  } finally {act(()=>root.unmount());}
});
