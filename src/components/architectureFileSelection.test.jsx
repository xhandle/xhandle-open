import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {filterSelectableRepoFiles,fetchRepositoryContext,FileTypeSelectorModal} from './generateFunctionalDecompositionFromGitHub';
import {sourceExtensions} from '../features/code-architecture-context/sourceLanguages';
import {inspectUnit} from '../features/semantic-experiment/sourceIndex';
jest.mock('./ArchitectureReportViewer',()=>()=>null);

global.IS_REACT_ACT_ENVIRONMENT=true;
const files=['README.md','docs/intro.MD','README.markdown','examples/simple.py','tests/quick.py',
  'dist/bundle.js','vendor/ext.py','config.yaml','image.png','notes.txt','model.bin','analysis.ipynb',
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
test('select all in advanced selection cannot reintroduce unsupported types',async()=>{
  const host=document.createElement('div'),root=createRoot(host);
  const onConfirm=jest.fn();
  try{
    await act(async()=>root.render(<FileTypeSelectorModal open files={files} onConfirm={onConfirm}/>));
    expect(host.textContent).not.toMatch(/\.md|\.bin|\.yaml/i);
    const buttons=[...host.querySelectorAll('button')];
    act(()=>buttons.find(b=>b.textContent.trim()==='Select all').click());
    act(()=>buttons.at(-1).click());
    expect(onConfirm.mock.calls[0][0].sort()).toEqual(['.go','.h','.mts','.py']);
  }finally{act(()=>root.unmount());}
});
