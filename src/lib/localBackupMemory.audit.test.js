// Prevention regressions for the memory investigation findings.
jest.mock('idb',()=>({openDB:jest.fn()}));
jest.mock('../features/design-management/artifacts/artifactRepository',()=>({
 ARTIFACT_DB:'xhandle-design-artifacts',ARTIFACT_STORES:['metadata','revisions','jobs','baselines','presentations'],
 openArtifactDatabase:()=>require('idb').openDB('xhandle-design-artifacts',2),
}));
jest.mock('../components/utils/traceabilityDb',()=>({ensureTraceabilitySchema:jest.fn(),openTraceabilityDB:jest.fn()}));
jest.mock('../features/workspace-graph',()=>({WORKSPACE_GRAPH_DB_NAME:'graph',WORKSPACE_GRAPH_DB_VERSION:1,WORKSPACE_GRAPH_STORES:{projects:'projects'},openWorkspaceGraphDB:jest.fn()}));
let service,openDB,listeners;
beforeEach(()=>{
 jest.resetModules();localStorage.clear();listeners=[];
 openDB=require('idb').openDB;service=require('./localBackupService');
 for(const target of [window,document]){
  const original=target.addEventListener.bind(target);
  jest.spyOn(target,'addEventListener').mockImplementation((type,fn,...args)=>{listeners.push([target,type,fn]);original(type,fn,...args);});
 }
});
afterEach(()=>{for(const [target,type,fn] of listeners)target.removeEventListener(type,fn);jest.restoreAllMocks();delete document.visibilityState;delete window.showDirectoryPicker;});
const flush=async()=>{for(let i=0;i<80;i++)await Promise.resolve();};
test('hiding dirty workspace with backups disabled/no folder performs no database reads',async()=>{
 localStorage.setItem('xhandle.backup.settings.v1',JSON.stringify({autoBackupEnabled:false}));
 await service.initializeLocalBackupRuntime();
 const now=Date.now();jest.spyOn(Date,'now').mockReturnValue(now+1000);
 window.dispatchEvent(new CustomEvent('xhandle:data-changed'));
 expect(service.getLocalBackupState().pendingChanges).toBe(true);
 Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
 document.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('visibilitychange'));
 await flush();expect(openDB).not.toHaveBeenCalled();
 await service.backupNow({source:'visibility',silentIfUnavailable:true});expect(openDB).not.toHaveBeenCalled();
});
test('manual folder backup checks destination before reading any workspace store',async()=>{
 window.showDirectoryPicker=jest.fn();
 openDB.mockResolvedValue({get:jest.fn().mockResolvedValue(null),close:jest.fn()});
 await expect(service.backupNow()).rejects.toThrow('Choose a backup folder');
 expect(openDB).toHaveBeenCalledTimes(1);
 expect(openDB.mock.calls[0][0]).toBe('xHandleBackupConfig');
});
test('overlapping backups share one snapshot and close failed snapshot connections',async()=>{
 window.showDirectoryPicker=jest.fn();
 const handle={queryPermission:jest.fn().mockResolvedValue('granted'),getFileHandle:async()=>({createWritable:async()=>({write:async()=>{},abort:async()=>{},close:async()=>{}})})};
 let rejectRead;const read=jest.fn(()=>new Promise((resolve,reject)=>{rejectRead=reject;}));
 const close=jest.fn();
 openDB.mockImplementation(name=>Promise.resolve(name==='xHandleBackupConfig'?{get:async()=>handle,close:jest.fn()}:{objectStoreNames:{contains:()=>true},transaction:()=>({objectStore:()=>({getAll:read,getAllKeys:async()=>[],indexNames:[],keyPath:null})}),close}));
 const first=service.backupNow({silentIfUnavailable:true});const second=service.backupNow({silentIfUnavailable:true});
 expect(second).toBe(first);await flush();expect(read).toHaveBeenCalledTimes(1);
 await expect(service.backupNow({mode:'download'})).rejects.toThrow('already running');
 rejectRead(new Error('fixture failure'));await first;expect(close).toHaveBeenCalledTimes(1);
 expect(service.getLocalBackupState().busy).toBe(false);
});
test('startup does not open or parse the backup file just to show folder status',async()=>{
 window.showDirectoryPicker=jest.fn();
 localStorage.setItem('xhandle.backup.settings.v1',JSON.stringify({autoBackupEnabled:false}));
 const handle={name:'fixture',queryPermission:async()=> 'granted',getFileHandle:jest.fn(()=>{throw new Error('Do not read snapshot during startup');})};
 const close=jest.fn();openDB.mockResolvedValue({get:async()=>handle,close});
 await service.initializeLocalBackupRuntime();
 expect(service.getLocalBackupState().folderConfigured).toBe(true);
 expect(handle.getFileHandle).not.toHaveBeenCalled();expect(close).toHaveBeenCalled();
});

test('active assurance work defers automatic backup and manual backup remains available',async()=>{
 const {deferAutomaticBackups}=require('./localBackupEvents');
 const release=deferAutomaticBackups();
 await service.backupNow({source:'auto:change',silentIfUnavailable:true});
 expect(openDB).not.toHaveBeenCalled();
 expect(service.getLocalBackupState().pendingChanges).toBe(true);
 release();release();
 expect(require('./localBackupEvents').automaticBackupDeferred()).toBe(false);
});
test('a changing workspace aborts the streamed files instead of publishing a mixed backup',async()=>{
 window.showDirectoryPicker=jest.fn();
 localStorage.setItem('xhandle.backup.settings.v1',JSON.stringify({autoBackupEnabled:false}));
 const abort=jest.fn(),close=jest.fn();let changed=false;
 const handle={queryPermission:async()=> 'granted',getFileHandle:async()=>({createWritable:async()=>({
  write:async()=>{if(!changed){changed=true;window.dispatchEvent(new CustomEvent('xhandle:data-changed'));}},abort,close,
 })})};
 openDB.mockImplementation(name=>Promise.resolve(name==='xHandleBackupConfig'?{get:async()=>handle,close:jest.fn()}:{version:1,objectStoreNames:{contains:()=>false},close:jest.fn()}));
 await service.initializeLocalBackupRuntime();
 let now=Date.now();jest.spyOn(Date,'now').mockImplementation(()=>now+=1000);
 await expect(service.backupNow()).rejects.toThrow('Workspace changed during backup');
 expect(abort).toHaveBeenCalledTimes(2);expect(close).not.toHaveBeenCalled();
 expect(service.getLocalBackupState().pendingChanges).toBe(true);
});

test.each(['auto:change','visibility','manual'])('folder backup %s writes only the requested snapshot files',async source=>{
 jest.useFakeTimers();
 try {
  window.showDirectoryPicker=jest.fn();
  const stream=require('./streamLocalBackup');
  const writeSnapshot=stream.streamLocalBackup;
  jest.spyOn(stream,'streamLocalBackup').mockImplementation(options=>writeSnapshot({...options,configs:[]}));
  const close=jest.fn(),abort=jest.fn();
  const handle={queryPermission:async()=> 'granted',getFileHandle:jest.fn(async()=>({
   createWritable:async()=>({write:async()=>{},abort,close}),
  }))};
  openDB.mockImplementation(name=>Promise.resolve(name==='xHandleBackupConfig'
   ? {get:async()=>handle,close:jest.fn()}
   : {version:1,objectStoreNames:{contains:()=>false},close:jest.fn()}));
  await service.initializeLocalBackupRuntime();
  const work=service.backupNow({source});
  if(source!=='manual')await expect(service.backupNow()).rejects.toThrow('already running');
  await work;
  const names=handle.getFileHandle.mock.calls.map(([name])=>name);
  const expected=source==='manual'?[expect.stringMatching(/^xhandle-backup-\d.*\.json$/),'xhandle-backup-latest.json']:['xhandle-backup-latest.json'];
  expect(names).toEqual(expected);
  expect(close).toHaveBeenCalledTimes(expected.length);
  expect(abort).not.toHaveBeenCalled();
 }finally{jest.useRealTimers();}
});
