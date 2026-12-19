import {createDiskArchiveSink} from '../code-architecture-transfer/diskArchiveSink';

// Small downloads also work offline. Spill larger files to the local server.
export async function downloadHazardFile(name,type,parts) {
  let sink, url, pending='';
  try {
    for (const part of parts) {
      pending+=part;
      if (pending.length>=262144) {
        sink ||= await createDiskArchiveSink(name);
        await sink.write(pending);
        pending='';
      }
    }
    if (sink) {
      if (pending) await sink.write(pending);
      url=(await sink.finish()).url;
    } else {
      url=URL.createObjectURL(new Blob([pending],{type}));
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    const link=document.createElement('a');
    link.href=url;
    link.download=name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (error) {
    if (sink) await sink.abort().catch(()=>{});
    throw error;
  }
}
