import {ensureHazardAnalysisRowIds} from '../project-hazard-analysis/classificationResolutionStatus';
import {hazardResultCell} from './hazardCsvStream';
import {SAFETY_CSCI_COLUMN,SAFETY_OWNER_NAMES_COLUMN} from '../code-architecture-context/safetyCsciAllocation';

// The exchange report has a fixed schema. Keep the native Summary intact for
// round-trip edits, context filtering and links to the architecture.
const supplemental = {
  'Analysis Level':['Safety Significance','Safety Significance Rationale'],
  'Proposed Allocation':[SAFETY_CSCI_COLUMN,SAFETY_OWNER_NAMES_COLUMN],
  'Verification Method / Acceptance Intent':['Verification Type','Verification Status'],
};
const columns = [
  ['Scenario ID'],
  ['Operational Scenario'],
  ['Scenario Context / Scope','Scenario Scope','Operational Mode','Operating Conditions','Context Assumptions'],
  ['Analysis Boundary / Control Structure','Control Structure'],
  ['Control Action ID'],
  ['Controller / Function (From)','Function (From)'],
  ['Controlled Process / Function (To)','Function (To)'],
  ['Control Action (Functional Abstraction)','Control Action'],
  ['Analysis Level'],
  ['Evidence Status','Evidence Status','Action Basis'],
  ['Guide Phrase'],
  ['Guide Phrase Applicability','Guide Phrase Applicability Rationale'],
  ['Context'],
  ['UCA / Software Deviation ID','UCA / SD ID'],
  ['Unsafe Control Action / Software Deviation','Unsafe Control Action'],
  ['Hazard IDs'],
  ['System-Level Hazard(s)','Hazard'],
  ['Loss IDs'],
  ['Losses','Loss'],
  ['System Safety Constraint(s)','Safety Constraint'],
  ['Loss Scenario ID'],
  ['Causal Loss Scenario (Hypothesized)','Causal Scenario'],
  ['Derived Safety Constraint ID'],
  ['Derived Safety Constraint / Requirement (Proposed)','Software Safety Requirement'],
  ['Proposed Allocation'],
  ['Verification ID'],
  ['Verification Method / Acceptance Intent','Verification'],
  ['Source CSV','Source Sheet'],
  ['Source CSV Record Numbers (Header = 1)','Source Records (Header = 1)'],
  ['Function (From) [Source]'],
  ['Control Action [Source]'],
  ['Function (To) [Source]'],
  ['Related Source Files','Related Source File(s)','Source Line Ranges'],
  ['Source Evidence (Exact CSV Control Action Details)','Source Evidence'],
  ['Source Coverage'],
];

export function scenarioReport(sheet) {
  const [headers,...rows] = sheet[0].includes('Review Status') ? ensureHazardAnalysisRowIds(sheet) : sheet;
  const indexes = columns.map(([name,...fields]) => (fields.length ? fields : [name]).map(field => headers.indexOf(field)));
  if (indexes.some(group => group.includes(-1))) throw new Error('Missing scenario report columns.');
  const extras = columns.map(([name])=>(supplemental[name] || []).map(field=>headers.indexOf(field)).filter(i=>i>=0));
  const report = rows.map(row => indexes.map((group,column) => {
    const text = hazardResultCell([...group.map(i => row[i]),...extras[column].map(i=>row[i] && headers[i]+' — '+row[i])].filter(Boolean).join('\n')) || 'Not evidenced';
    // Preserve the original data in the saved summary. Escape spreadsheet formulas on export.
    return /^\s*[=+@-]/.test(text) ? "'" + text : text;
  }));
  return [columns.map(([name]) => name), ...report];
}
