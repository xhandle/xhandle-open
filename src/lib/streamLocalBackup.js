// The version-1 JSON format is unchanged. Only one bounded database page is
// retained while the destination applies backpressure between writes.
export async function streamLocalBackup({configs, localEntries, write, createdAt=new Date().toISOString()}) {
  const indexedDB = {};
  let totalRecords = 0;
  await write('{"data":{"localStorage":' + JSON.stringify({entries:localEntries}) + ',"indexedDB":{');
  for (let c=0;c<configs.length;c++) {
    const config=configs[c], db=await config.open();
    try {
      const names=(config.stores?Object.keys(config.stores):Array.from(db.objectStoreNames)).filter(name=>db.objectStoreNames.contains(name));
      indexedDB[config.name]={version:db.version,stores:{}};
      await write((c?',':'')+JSON.stringify(config.name)+':{"version":'+db.version+',"stores":{');
      for(let s=0;s<names.length;s++) {
        const name=names[s], schemaTx=db.transaction(name,'readonly'), store=schemaTx.objectStore(name);
        const metadata={keyPath:store.keyPath??null,autoIncrement:!!store.autoIncrement,indexes:Array.from(store.indexNames).map(name=>{
          const index=store.index(name);return {name,keyPath:index.keyPath,unique:index.unique,multiEntry:index.multiEntry};
        })};
        await schemaTx.done;
        indexedDB[config.name].stores[name]=metadata;
        await write((s?',':'')+JSON.stringify(name)+':'+JSON.stringify(metadata).slice(0,-1)+',"records":[');
        let after, first=true;
        while(true) {
          const tx=db.transaction(name,'readonly'), pageStore=tx.objectStore(name);
          const range=after===undefined?undefined:IDBKeyRange.lowerBound(after,true);
          // Queue keys and values in the same transaction before awaiting either.
          const [records,keys]=await Promise.all([pageStore.getAll(range,32),pageStore.getAllKeys(range,32)]);
          await tx.done;
          if(!keys.length)break;
          for(let i=0;i<keys.length;i++) {
            if(config.includeRecord?.(name,keys[i])===false)continue;
            await write((first?'':',')+JSON.stringify({key:keys[i],value:records[i]}));first=false;totalRecords++;
          }
          after=keys[keys.length-1];
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        await write(']}');
      }
      await write('}}');
    } finally {db.close();}
  }
  const manifest={schemaVersion:1,createdAt,app:'xHandle Lite',localStorageKeyCount:localEntries.length,indexedDbDatabases:Object.keys(indexedDB),indexedDbRecordCount:totalRecords};
  await write('}},"manifest":'+JSON.stringify(manifest)+'}');
  // Summary metadata only: never keep exported records in the renderer.
  return {manifest,data:{localStorage:{entries:localEntries},indexedDB}};
}
