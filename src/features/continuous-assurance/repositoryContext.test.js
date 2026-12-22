import {boundedSourcePatch} from './sourceDiffTriage';
import {extraEvidence} from './repositoryContext';

test('follows callback bindings, cited lines and pinned imports outside a section',()=>{
 const file={path:'src/view.js',patch:''};
 const after="import read from './read';\n"+'x'.repeat(90000)+'\nread()';
 const plan={inventory:new Map([['src/read.jsx',{entryKind:'file'}]]),
   snapshots:new Map([[file.path,{after}],['src/parent.js',{after:'onOpen={showRow}'}]])};
 const text=extraEvidence(plan,file,['missing onOpen'],[{line:3,next:[]}]);
 expect(text).toContain('src/read.jsx');
 expect(text).toContain('onOpen={showRow}');
 expect(text).toContain('3 read()');
});

test('the actual unified diff format selects added lines beyond the context budget',()=>{
  const after='x'.repeat(86000)+'\nsave()';
  const file={path:'src/a.js',patch:boundedSourcePatch('',after,{maxPatch:100000}).patch};
  const plan={snapshots:new Map([[file.path,{after}]])};
  expect(extraEvidence(plan,file,[],[])).toContain('2 save()');
});

test('caller callback names reveal object and JSX providers after many forwarding sites',()=>{
  const file={path:'src/consumer.js',patch:''};
  const snapshots=new Map([
    [file.path,{after:'if (retrySection?.()) onOpen?.();'}],
    ['src/forward.js',{after:'<Next onOpen={props.onOpen}/>\n'.repeat(45)}],
    ['src/provider.js',{after:'build({\n retrySection:()=>allow()\n});\n<View onOpen={display}/>'}],
  ]);
  const text=extraEvidence({snapshots},file,['Provider not visible'],[]);
  expect(text).toContain('retrySection:()=>allow()');
  expect(text).toContain('onOpen={display}');
  expect(text.length).toBeLessThan(30000);
});

test('finds property injection outside the caller without matching comparisons',()=>{
  const {memberAssignments}=require('./repositoryContext');
  const file={path:'src/use.js'};
  const snapshots=new Map([[file.path,{after:'store?.read(items)'}],
    ['src/setup.js',{after:'store.read === null;\nstore.read = makeReader();\nother.read = f;'}]]);
  expect(memberAssignments({snapshots},file)).toEqual([['src/setup.js',2,'store.read = makeReader();']]);
});
