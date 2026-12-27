import {hazardCsvTransferRun} from './hazardCsvTransfer';
import {PAGED_HAZARD} from './hazardRowIndex';
import {hazardCsvParts} from './hazardCsvStream';
import {parseCsv} from '../../lib/csv';
import {planHazardAnalysisCsvRows} from '../project-hazard-analysis/hazardAnalysisCsv';

test('prepare omits only the derived Summary cache and preserves evidence and other sheets',()=>{
 const run={id:'draft',generatedSheets:{Summary:[['Hazard'],['']],Other:[['evidence']]},summaryRows:[{Hazard:'',row:['']}],architectureRowsSnapshot:[{evidence:'original'}],userPreprocessing:{one:{values:{Hazard:'manual'}}},csvImportPreviousSummary:[['prior']]};
 const transfer=hazardCsvTransferRun(run);expect(transfer.summaryRows).toBeUndefined();
 for(const key of ['generatedSheets','architectureRowsSnapshot','userPreprocessing','csvImportPreviousSummary'])expect(transfer[key]).toBe(run[key]);
 expect(run.summaryRows).toHaveLength(1);
});
test('apply transfers table and source-guard fields without cloning evidence or undo history again',()=>{
 const run={id:'draft',projectId:'project',repoId:'repo',hazardMethod:'STPA',organizationProfileProvenance:{policy:'A'},generatedSheets:{Summary:[['Hazard'],['']],Other:[['history']]},summaryRows:[{}],architectureRowsSnapshot:['large'],csvImportPreviousSummary:[['old']]};
 const transfer=hazardCsvTransferRun(run,true);expect(transfer.generatedSheets).toEqual({Summary:run.generatedSheets.Summary});expect(transfer.organizationProfileProvenance).toBe(run.organizationProfileProvenance);
 expect(transfer.architectureRowsSnapshot).toBeUndefined();expect(transfer.csvImportPreviousSummary).toBeUndefined();
});
test('paged sources stay unchanged and legacy sources retain their only available row representation',()=>{
 const paged={id:'saved',[PAGED_HAZARD]:{revision:'r'}};expect(hazardCsvTransferRun(paged)).toBe(paged);
 const legacy={id:'legacy',summaryRows:[{Hazard:'preserve'}]};expect(hazardCsvTransferRun(legacy)).toBe(legacy);
});

test('result CSV omits review labels and round-trips evidence without editing the saved analysis', () => {
 const source = [
  ['Raw Analysis Row ID', 'Review Status', 'Guide Phrase Applicability Review Status', 'Guide Phrase Applicable', 'Hazard'],
  ['RAW-A', 'Pending Review', 'AI assessed', 'Needs Review', 'Needs review: Timing evidence is absent.'],
 ];
 const exported = parseCsv([...hazardCsvParts(source)].join(''));
 expect(exported).toEqual([
  ['Raw Analysis Row ID', 'Guide Phrase Applicable', 'Hazard'],
  ['RAW-A', 'Undetermined', 'Timing evidence is absent.'],
 ]);
 expect(planHazardAnalysisCsvRows(source, exported)).toMatchObject({errors: [], changedRowCount: 0});
 expect(source[1][3]).toBe('Needs Review');
});
