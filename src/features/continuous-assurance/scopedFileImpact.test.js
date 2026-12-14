import {assessScopedFileImpact} from './scopedFileImpact';
global.TextEncoder=require('util').TextEncoder;
Object.defineProperty(global,'crypto',{value:require('crypto').webcrypto,configurable:true});
const observation={baselineSha:'a'.repeat(40),targetSha:'b'.repeat(40)},change={kind:'added',path:'UntypedNote'};
const args=extra=>({repo:{owner:'example',repo:'control'},change,observation,referenced:false,context:{text:'Synthetic controller'},readFile:async()=>({content:'Example note\n'}),request:async()=>JSON.stringify({classification:'plain_text',impact:'none',reason:'A non-executable prose note.'}),...extra});
test('assesses extensionless prose at the pinned revision with content hashes and no invented functions',async()=>{
 const readFile=jest.fn(async()=>({content:'Example note\n'}));
 const result=await assessScopedFileImpact(args({readFile}));
 expect(result).toMatchObject({decision:'no-impact',evidence:{classification:'plain_text',baselineSha:observation.baselineSha,targetSha:observation.targetSha,beforeDigest:null}});
 expect(result.evidence.afterDigest).toMatch(/^[a-f0-9]{64}$/);
 expect(readFile).toHaveBeenCalledTimes(1);expect(readFile.mock.calls[0][0].ref).toBe(observation.targetSha);
});
test.each(['configuration','unknown'])('%s remains a manual assessment instead of silently skipping it',async classification=>{
 await expect(assessScopedFileImpact(args({request:async()=>({classification,impact:'possible',reason:'May change runtime behavior'})}))).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
});
test('extensionless executable code continues to scoped source analysis',async()=>{
 await expect(assessScopedFileImpact(args({readFile:async()=>({content:'#!/usr/bin/env python\nrun()'}),request:async()=>({classification:'source_code',impact:'possible',reason:'Executable script'})}))).resolves.toMatchObject({decision:'analyze'});
});
test('a non-source claim cannot discard existing architecture references',async()=>{
 await expect(assessScopedFileImpact(args({referenced:true}))).rejects.toThrow('Saved architecture relationships');
});
test.each(['No relationships.',{classification:'plain_text',impact:'none'}, {classification:'plain_text',impact:'maybe',reason:'Unclear'}])('rejects incomplete or malformed assessment %p',async reply=>{
 await expect(assessScopedFileImpact(args({request:async()=>reply}))).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
});
test('never claims complete coverage for oversized content and propagates transport failures',async()=>{
 const request=jest.fn();await expect(assessScopedFileImpact(args({readFile:async()=>({content:'x'.repeat(60001)}),request}))).rejects.toThrow('completely');expect(request).not.toHaveBeenCalled();
 await expect(assessScopedFileImpact(args({request:async()=>{throw new Error('Provider unavailable');}}))).rejects.toThrow('Provider unavailable');
});
test('modified files include both exact revisions in the impact assessment',async()=>{
 const readFile=jest.fn(async({ref})=>({content:ref===observation.baselineSha?'Old note':'New note'})),request=jest.fn(async()=>({classification:'plain_text',impact:'none',reason:'Prose only'}));
 const result=await assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'},readFile,request}));
 expect(readFile.mock.calls.map(([options])=>options.ref)).toEqual([observation.baselineSha,observation.targetSha]);
 expect(result.evidence.beforeDigest).not.toBe(result.evidence.afterDigest);
 expect(request.mock.calls[0][0].prompt).toContain('Old note');expect(request.mock.calls[0][0].prompt).toContain('New note');
});

test('a hash-matched approved note keeps its classification across prose-only modifications without another model verdict',async()=>{
 const {digestText}=require('../code-architecture-context/codeSourceAcquisition');
 const before='Example note\nExample note two\n',after='Example\nExample 2\nExample 3\n';
 const approvedAssessment={classification:'plain_text',impact:'none',afterDigest:await digestText(before),targetSha:observation.baselineSha};
 const request=jest.fn(async()=>({classification:'unknown',impact:'possible',reason:'Hypothetical runtime data'}));
 const result=await assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'},approvedAssessment,readFile:async({ref})=>({content:ref===observation.baselineSha?before:after}),request}));
 expect(result).toMatchObject({decision:'no-impact',evidence:{method:'approved-prose-continuation-v1',approvedContentDigest:approvedAssessment.afterDigest,targetSha:observation.targetSha}});
 expect(request).not.toHaveBeenCalled();
});

test.each(['enabled=true\n','#!/bin/sh\nrun\n','import os\n','{"mode":"active"}','run service\n'])('new executable/configuration syntax %p invalidates prose continuation',async after=>{
 const {digestText}=require('../code-architecture-context/codeSourceAcquisition');
 const before='Example note\n',request=jest.fn(async()=>({classification:'configuration',impact:'possible',reason:'New runtime behavior'}));
 await expect(assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'},approvedAssessment:{classification:'plain_text',impact:'none',afterDigest:await digestText(before)},readFile:async({ref})=>({content:ref===observation.baselineSha?before:after}),request}))).rejects.toThrow('New runtime behavior');
 expect(request).toHaveBeenCalledTimes(1);
});

test('a mismatched prior hash and live references prevent reusing a prose verdict',async()=>{
 const {digestText}=require('../code-architecture-context/codeSourceAcquisition');
 const before='Example note\n',request=jest.fn(async()=>({classification:'unknown',impact:'possible',reason:'Needs current evidence'}));
 for(const extra of [{referenced:false,afterDigest:'wrong'},{referenced:true,afterDigest:await digestText(before)}]){
  await expect(assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'},referenced:extra.referenced,
   approvedAssessment:{classification:'plain_text',impact:'none',afterDigest:extra.afterDigest},readFile:async()=>({content:before}),request}))).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
 }
 expect(request).toHaveBeenCalledTimes(2);
});

test.each(['touch marker\n','sleep 30\n','Example(2)\n','Launch different work\n'])('approval reuse cannot bypass fresh source analysis for %p',async after=>{
 const {digestText}=require('../code-architecture-context/codeSourceAcquisition');
 const before='Example note\n',request=jest.fn(async()=>({classification:'source_code',impact:'possible',reason:'Executable behavior'}));
 const result=await assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'},
  approvedAssessment:{classification:'plain_text',impact:'none',afterDigest:await digestText(before)},readFile:async({ref})=>({content:ref===observation.baselineSha?before:after}),request}));
 expect(result.decision).toBe('analyze');expect(request).toHaveBeenCalledTimes(1);
});

test.each([{afterMode:'100755',afterEntryKind:'file'},{afterMode:'120000',afterEntryKind:'symlink'}])('file mode or kind transitions %p invalidate cached prose approval',async entry=>{
 const {digestText}=require('../code-architecture-context/codeSourceAcquisition');
 const before='Example note\n',request=jest.fn(async()=>({classification:'source_code',impact:'possible',reason:'Entry behavior changed'}));
 await assessScopedFileImpact(args({change:{...change,kind:'modified',beforeMode:'100644',beforeEntryKind:'file',...entry},
  approvedAssessment:{classification:'plain_text',impact:'none',afterDigest:await digestText(before)},readFile:async()=>({content:before}),request}));
 expect(request).toHaveBeenCalledTimes(1);
});

const cssChange={kind:'modified',path:'src/panel.css',beforeMode:'100644',afterMode:'100644',beforeEntryKind:'file',afterEntryKind:'file'};
const cssArgs=extra=>args({change:cssChange,readFile:async({ref})=>({content:ref===observation.baselineSha?'.panel { display: block; }':'.panel { display: grid; gap: 8px; color: var(--text); } @media (max-width: 600px) { .panel { grid-template-columns: 1fr; } }'}),...extra});
test('presentation CSS is accounted for without AI, with pinned evidence hashes',async()=>{
 const request=jest.fn();const result=await assessScopedFileImpact(cssArgs({request}));
 expect(result).toMatchObject({decision:'no-impact',evidence:{classification:'presentation',method:'css-presentation-v1',baselineSha:observation.baselineSha,targetSha:observation.targetSha}});
 expect(result.evidence.beforeDigest).not.toBe(result.evidence.afterDigest);expect(request).not.toHaveBeenCalled();
});
test.each([
 '@import "theme.css";', '.panel { background: url(image.png); }', '.panel { background: image-set("image.png" 1x); }',
 '.panel { --runtime-mode: active; }', '.panel { behavior: expression(run()); }', '.panel { color: red;',
 '$theme: red; .panel {color:$theme}', '.panel { background: u\\72l(image.png); }', '@font-face {src: url(font.woff)}',
])('CSS requiring dependency or syntax review is not silently skipped: %s',content=>{
 return expect(assessScopedFileImpact(cssArgs({readFile:async()=>({content})}))).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
});
test.each([{referenced:true},{change:{...cssChange,afterMode:'120000',afterEntryKind:'symlink'}},{change:{...cssChange,kind:'renamed',previousPath:'src/source.js'}}])('CSS retains reference and entry safeguards: %p',extra=>{
 return expect(assessScopedFileImpact(cssArgs(extra))).rejects.toMatchObject({code:'ARCHITECTURE_IMPACT_REVIEW_REQUIRED'});
});
test('new presentation stylesheets and empty stylesheets have no invented relationships',async()=>{
 const result=await assessScopedFileImpact(cssArgs({change:{...cssChange,kind:'added'},readFile:async()=>({content:''})}));
 expect(result).toMatchObject({decision:'no-impact',evidence:{beforeDigest:null,classification:'presentation'}});
});
