import {createValueAssembler} from '../code-architecture-transfer/archiveValueStream';
import {PAGED_HAZARD} from './hazardRowIndex';
import {SAFETY_CSCI_COLUMN} from '../code-architecture-context/safetyCsciAllocation';

const fields = new Set(['id','projectId','repoId','generatedSheets','organizationProfileProvenance']);
const summaryFields = new Set(['Scenario ID','Operational Scenario','Operational Context ID','Context ID',
  'Source Records (Header = 1)','UCA / SD ID','Unsafe Control Action','Safety Significance',
  'Safety Classification',SAFETY_CSCI_COLUMN,'Guide Phrase','Scenario Part','Function (From)','Control Action','Function (To)']);

export function sheetReadOptions(run, audit = false) {
  if (!run[PAGED_HAZARD] || run[PAGED_HAZARD].kind === 'ordinal') return {};
  const sheets = new Set(['Functional Decomposition','Guide Phrase Decisions',audit ? 'Scenario Audit' : 'Summary']);
  return {tableOnly:true, assemblerFactory() {
    const columns = new Map();
    return createValueAssembler({
      omitField(path,key) {
        if (!path.length) return !fields.has(key);
        return path.length === 1 && path[0] === 'generatedSheets' && !sheets.has(key);
      },
      mapArrayItem(path,index,row) {
        if (audit || path.length !== 2 || path[0] !== 'generatedSheets' || !Array.isArray(row)) return row;
        const sheet = path[1];
        if (!index) columns.set(sheet,row.reduce((keep,name,i)=>{
          if (sheet === 'Summary' ? summaryFields.has(name) :
            sheet !== 'Functional Decomposition' || !['Control Action Details','Source Line Ranges'].includes(name)) keep.push(i);
          return keep;
        },[]));
        return columns.get(sheet).map(i=>row[i]);
      }
    });
  }};
}
