import {hazardJsonDigest} from './hazardJson';
export const ownershipIdentity=cells=>hazardJsonDigest(['hazard-analyst-v1',...['Trace ID','Function (From)','Control Action','Function (To)','Guide Phrase','Operational Context ID'].map(key=>String(cells[key]??''))]);
export const sourceOwnershipCells=row=>({'Trace ID':row.traceId,'Function (From)':row.fromFunction,'Control Action':row.controlAction,'Function (To)':row.toFunction,'Guide Phrase':row.guidePhrase,'Operational Context ID':row.operationalContextId});
