/* global globalThis */
export const BACKUP_DATA_CHANGED_EVENT = "xhandle:backup-data-changed";

export function notifyBackupDataChanged(detail = {}) {
  if (typeof window === "undefined") {
    if (typeof globalThis !== "undefined" && typeof globalThis.postMessage === "function") globalThis.postMessage({ event: BACKUP_DATA_CHANGED_EVENT, detail });
    return;
  }
  window.dispatchEvent(new CustomEvent(BACKUP_DATA_CHANGED_EVENT, { detail }));
}

export const BACKUP_IDLE_EVENT = 'xhandle:backup-work-idle';
let activeWork = 0;
export const automaticBackupDeferred = () => activeWork > 0;
export function deferAutomaticBackups() {
  activeWork++;
  let released=false;
  return () => {
    if(released)return;
    released=true;activeWork--;
    if(!activeWork && typeof window!=='undefined')window.dispatchEvent(new Event(BACKUP_IDLE_EVENT));
  };
}
