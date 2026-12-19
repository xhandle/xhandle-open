import { parseCodeArchitectureCsv } from '../code-architecture-context/codeArchitectureCsvImport';
import hashLibrary from 'hash.js';

const unique = items => [...new Set(items.filter(Boolean))];
const base = file => file.split('/').pop();
const identity = value => 'source-unit:' + hashLibrary.sha256().update(JSON.stringify(value)).digest('hex');

// Preserve the imported semantic model while giving the code view its own file/symbol identities.
export function fileProject(csv, report, sites = []) {
  const {roles, callers, edges, ledger} = report;
  const rows = parseCodeArchitectureCsv(csv);
  if (rows.length !== edges.length) throw Error('Source graph and CSV lengths differ');
  if (ledger.some(x=>!x?.trace || !x.evidence)) throw Error('Source evidence mismatch in ledger');
  const byRole = new Map(roles.map(r => [r.key,r]));
  const path = new Map(callers.map(([id,file]) => [id,file]));
  const targets = new Map(sites.map(s => [s.ref,s.targets]));
  const names = new Map();
  for (const file of unique([...path.values(),...ledger.map(x=>x.evidence.fromFile)])) {
    if (!names.has(base(file))) names.set(base(file),new Set());
    names.get(base(file)).add(file);
  }
  function fileLabel(file) {
    const parts = file.split('/');
    const peers = [...names.get(base(file))];
    for (let n=1;n<parts.length;n++) {
      const suffix=parts.slice(-n).join('/');
      if (peers.every(p=>p===file || !p.endsWith('/'+suffix))) return suffix;
    }
    return file;
  }
  return {rows: rows.map((row,i) => {
    const edge = edges[i], snapshot = row.functionalCsvSnapshot;
    const refs = edge.refs.map(id => ledger[id-1]);
    if (refs.some(x=>!x) || JSON.stringify(refs.map(x=>x.trace)) !== JSON.stringify(snapshot.sourceTraceIds) ||
        JSON.stringify(edge.refs.map(String)) !== JSON.stringify(snapshot.sourceRowRefs) ||
        row.controlAction !== edge.action) throw Error('Source evidence mismatch at row '+(i+1));
    const output = {traceId:row.traceId, edgeId:row.traceId, action:row.controlAction,
      controlActionDetails:row.controlDetails, functionalCsvSnapshot:{...snapshot,units:{}},
      hazardAnalysisEligibility:row.hazardAnalysisEligibility,
      hazardAnalysisEligibilitySource:row.hazardAnalysisEligibilitySource,
      hazardAnalysisEligibilityRationale:row.hazardAnalysisEligibilityRationale};
    for (const side of ['from','to']) {
      const role=byRole.get(edge[side]), arch=row[side+'Architecture'];
      if (role.name!==row[side+'Function'] || role.path.some((value,j)=>value!==arch[['subsystem','csci','csc'][j]]))
        throw Error('Source endpoint mismatch at row '+(i+1));
      output.functionalCsvSnapshot.units[side]={id:row[side+'NodeId'],label:role.name};
      const owned = unique(role.callers.map(id=>path.get(id)));
      const cited = refs.map(x=>x.evidence).filter(ev=>owned.includes(ev.fromFile));
      const candidates = side==='to' ? unique(edge.refs.flatMap(id=>targets.get(id)||[])
        .filter(id=>role.callers.includes(id)).map(id=>path.get(id))) : [];
      const local=side==='to' && edge.basis?.startsWith('Distinct local operation');
      const config=side==='from' && edge.basis==='launch parameter file';
      const external=arch.subsystem==='External';
      let files = unique(cited.map(ev=>ev.fromFile));
      if (!files.length) files=candidates.length ? candidates : owned;
      if (local) files=unique(refs.slice(1).map(x=>x.evidence.fromFile));
      if (config) files=unique(refs.map(x=>x.evidence.fromFile).filter(f=>/\.ya?ml$/i.test(f)));
      if (external) files=[];
      const file = files.length===1 ? files[0] : '';
      const csu = file ? fileLabel(file) : external ? 'External interface' :
        files.length ? 'Multiple candidate files' : 'Source file unknown';
      const symbols=unique(cited.map(ev=>ev.fromSymbol||ev.from));
      let symbol = symbols.length===1 ? symbols[0] : '';
      if (local) symbol=edge.basis.slice('Distinct local operation '.length);
      else if (side==='to' && candidates.length===1 && !cited.length) {
        const expressions=unique(refs.map(x=>x.evidence.to));
        if (expressions.length===1) symbol=expressions[0];
      }
      const label = file ? symbol || (config ? 'Parameters' : role.name) : role.name;
      const unit = {...arch,csu};
      output[side]=label;
      output[side+'Details']=row[side+'Details'] || role.details;
      output[side+'Architecture']=unit;
      output[side+'File']=files.join(', ');
      output[side+'NodeId']=identity([unit,files,label]);
    }
    output.architecture=output.fromArchitecture;
    output.codeEvidence={files:unique(refs.map(x=>x.evidence.fromFile)),rowRefs:edge.refs};
    return output;
  })};
}
