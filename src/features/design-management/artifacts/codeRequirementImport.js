import { ARTIFACT_KINDS, CHILD_SOFTWARE_REQUIREMENT_IDS_LABEL } from '../../code-architecture-assurance/artifactDefinitions';
import { parentIdsFromRow, readSavedArtifactRows, storageKeyFor } from '../../code-architecture-assurance/artifactUtils';
import { csciMappingLabel, requirementCsciKeys } from '../../code-architecture-assurance/requirementCsciMapping';
import { architectureScopeKey } from '../../../components/architectureSceneScope';
import { importsCodeRequirements } from './requirementDerivation';

const kindFor = config => config.templateId === 'system-spec' ? ARTIFACT_KINDS.SYSTEM : ARTIFACT_KINDS.SOFTWARE;
const sourceType = 'code-architecture-requirement';
const scopeSourceType = 'code-architecture-specification-scope';
// Preserve the attribute key in saved revisions and evidence hashes.
const storedChildSoftwareIds = 'Parent Software Requirements';
const childSoftwareAttributeLabels = { [storedChildSoftwareIds]: CHILD_SOFTWARE_REQUIREMENT_IDS_LABEL };

export function importedSystemRequirementAttributeLabels(meta) {
  if (meta.templateId === 'system-spec' && importsCodeRequirements(meta.config)) return childSoftwareAttributeLabels;
}

export function codeRequirementEvidenceAttributeLabel(source, key) {
  if (key === storedChildSoftwareIds && (source.sourceType === sourceType || source.templateId === 'system-spec')) {
    return CHILD_SOFTWARE_REQUIREMENT_IDS_LABEL;
  }
  return key;
}

function specificationScope(config) {
  const keys = config.csciScope?.csciKeys || config.codeScopeKeys || [];
  const label = config.unallocatedSoftware ? 'Software awaiting CSCI allocation'
    : config.csciScope ? csciMappingLabel(keys[0]) : config.system;
  return { keys, label };
}

export function codeRequirementStorageKey(config) {
  const { projectId, repoId } = config.codeRequirementSource;
  return storageKeyFor(kindFor(config), projectId, repoId);
}

async function readCodeRequirements(config, storage, signal) {
  const { projectId, repoId } = config.codeRequirementSource;
  const kind = kindFor(config);
  const rows = await readSavedArtifactRows(kind, projectId, repoId, { storage, signal });
  if (signal?.aborted) throw new DOMException('Requirement import paused.', 'AbortError');
  if (!rows.length) {
    const label = kind === ARTIFACT_KINDS.SYSTEM ? 'system' : 'software';
    throw new Error(`No saved ${label} requirements are available for this repository. Generate them in Code-Based Architecture first.`);
  }
  return rows;
}

const attributeFields = {
  'Requirement Type': 'requirementType',
  Priority: 'priority',
  'Verification Method': 'verificationMethod',
  'Derived From Function': 'derivedFromFunction',
  'Derived From Interface': 'derivedFromInterface',
  'Linked Source Code': 'linkedSourceCode',
  'Linked Hazards': 'linkedHazards',
  'Safety Significant': 'safetySignificant',
  'Derivation Status': 'derivationStatus',
};

export async function captureCodeRequirementEntries(config, storage, { signal } = {}) {
  const { projectId, repoId } = config.codeRequirementSource;
  const kind = kindFor(config);
  const label = kind === ARTIFACT_KINDS.SYSTEM ? 'system' : 'software';
  const rows = await readCodeRequirements(config, storage, signal);
  const scopedKey = config.csciScope?.csciKeys?.[0];
  const allocated = config.unallocatedSoftware ? new Set(config.codeScopeKeys) : null;
  const ids = new Set();
  const entries = rows.flatMap(row => {
    const requirementId = String(row.id ?? '');
    if (!requirementId.trim() || ids.has(requirementId) || typeof row.requirementText !== 'string' || !row.requirementText.trim()) {
      throw new Error(`The saved ${label} requirements contain a missing or duplicate ID or an empty statement. Correct the source rows before importing.`);
    }
    ids.add(requirementId);
    const csciKeys = requirementCsciKeys(row);
    if ((scopedKey && !csciKeys.includes(scopedKey)) || (allocated && csciKeys.some(key => allocated.has(key)))) return [];
    const attributes = { 'Requirement ID': requirementId };
    for (const [label, field] of Object.entries(attributeFields)) {
      if (typeof row[field] === 'string' && row[field]) attributes[label] = row[field];
    }
    if (kind === ARTIFACT_KINDS.SYSTEM) {
      const childIds = parentIdsFromRow(row, 'parentSwRequirement', 'software-requirement');
      if (childIds.length) attributes[storedChildSoftwareIds] = childIds.join(', ');
    }
    if (csciKeys.length) attributes['CSCI Mapping'] = csciKeys.map(csciMappingLabel).join('; ');
    const refs = Array.isArray(row.sourceArchitectureRefs) ? row.sourceArchitectureRefs : [];
    const interfaces = refs.flatMap(ref => {
      if (!ref?.fromFunction || !ref.toFunction || !ref.controlAction || (scopedKey && ref.csci &&
          ![architectureScopeKey(ref), ref.fromCsciKey, ref.toCsciKey].includes(scopedKey))) return [];
      const endpointLabels = [ref.fromCsciKey, ref.toCsciKey].map(csciMappingLabel);
      return [{ from: ref.fromFunction, action: ref.controlAction, to: ref.toFunction,
        ...(endpointLabels.every(Boolean) ? { external: endpointLabels.some(label => /^External \/ /i.test(label)) } : {}) }];
    });
    return [{
      id: `${sourceType}:${encodeURIComponent(JSON.stringify([projectId, repoId, kind, requirementId]))}`,
      sourceType, workspaceType: 'code-architecture', projectId, repoId, kind, rowId: requirementId,
      ownerProjects: [{ id: projectId, workspaceType: 'code-architecture' }],
      title: requirementId, text: row.requirementText, attributes, interfaces,
    }];
  });
  const scope = specificationScope(config);
  entries.push({
    id: `${scopeSourceType}:${encodeURIComponent(JSON.stringify([projectId, repoId, kind, scopedKey || null, !!allocated]))}`,
    sourceType: scopeSourceType, workspaceType: 'code-architecture', projectId, repoId,
    title: scope.label, csciKeys: scope.keys, ownerProjects: [{ id: projectId, workspaceType: 'code-architecture' }],
    text: `Saved Code-Based Architecture scope for ${entries.length} ${label} requirements.`,
  });
  return entries;
}

const sectionsByType = {
  performance: 's3', interface: 's4', data: 's4', constraint: 's5', quality: 's5', 'non-functional': 's5', 'safety-related': 's5',
};

function requirementSection({ text, attributes }) {
  const type = attributes['Requirement Type']?.trim().toLowerCase();
  if (Object.hasOwn(sectionsByType, type)) return sectionsByType[type];
  if (/\b(?:latency|throughput|response time|execution time|processing time|frame rate|sampling rate|batch size|acceleration|memory (?:use|usage|limit)|resource (?:use|usage|budget)|\d+\s*(?:ms|fps|hz|mb|gb))\b/i.test(text)) return 's3';
  if (/\b(?:external interface|application programming interface|interface contract|message format|data exchange|input port|output port|communication protocol|endpoint|api)\b/i.test(text)) return 's4';
  return 's2';
}

export function codeRequirementSections(meta, sections, sources) {
  const rowsBySection = Object.fromEntries(sections.map(section => {
    const id = `${meta.id}:${section.id}`;
    return [section.id, [{ id, sectionId: section.id, parentId: null, kind: 'section', title: section.title, text: '', sourceIds: [], manual: false }]];
  }));
  const requirements = sources.entries.filter(source => source.sourceType === sourceType);
  const scopeEvidence = sources.entries.filter(source => source.sourceType === scopeSourceType);
  for (const source of requirements) {
    const sectionId = requirementSection(source);
    const rows = rowsBySection[sectionId];
    rows.push({
      id: `${meta.id}:import:${source.id}`, sectionId, parentId: rows[0].id, order: rows.length,
      kind: 'requirement', title: source.title, text: source.text, attributes: source.attributes,
      sourceIds: [source.id], sourceEvidence: [source], evidenceHash: sources.hash, manual: false,
    });
  }
  const addSummary = (sectionId, key, title, text, evidence = scopeEvidence) => {
    const rows = rowsBySection[sectionId];
    rows.push({ id: `${meta.id}:${sectionId}:${key}`, sectionId, parentId: rows[0].id, order: rows.length,
      title, text, kind: 'narrative', manual: false, sourceIds: evidence.map(entry => entry.id), sourceEvidence: evidence, evidenceHash: sources.hash });
  };
  const { keys: scopeKeys, label } = specificationScope(meta.config);
  const scopeText = !meta.config.unallocatedSoftware && scopeKeys.length > 1
    ? ` The architecture scope includes ${scopeKeys.length} CSCIs: ${scopeKeys.map(csciMappingLabel).join(', ')}.` : '';
  const functions = [...new Set(requirements.flatMap(source => (source.interfaces || []).map(entry => entry.from)))];
  const functionsText = functions.length ? ` Recorded functions include ${functions.slice(0, 12).join(', ')}.` : '';
  const coveredBehavior = functions.slice(0, 12).join(', ') || label;
  const level = meta.templateId === 'system-spec' ? 'system' : 'software';
  addSummary('s1', 'scope', 'Specification scope',
    `${label}. This draft contains ${requirements.length} saved ${level} requirements.${scopeText}${functionsText}`.slice(0, 16000));

  if (rowsBySection.s3.length === 1) {
    addSummary('s3', 'performance-scope', 'Performance scope',
      `The performance scope follows the saved behavior of ${coveredBehavior}.`.slice(0, 16000));
  }
  const interfaceEvidence = new Map();
  for (const source of requirements) for (const entry of source.interfaces || []) {
    if (meta.templateId === 'system-spec' && entry.external === false) continue;
    const key = JSON.stringify([entry.from, entry.action, entry.to]);
    if (!interfaceEvidence.has(key)) interfaceEvidence.set(key, { entry, source });
  }
  if (rowsBySection.s4.length === 1 && !interfaceEvidence.size) {
    const actions = [...new Set(requirements.map(source => source.attributes['Derived From Interface']).filter(Boolean))];
    addSummary('s4', 'interface-scope', 'Interface scope',
      (actions.length ? `Saved interface actions include ${actions.slice(0, 12).join(', ')}.` : `The interface scope is ${label} in the saved code-based architecture.`).slice(0, 16000));
  }
  let index = 0;
  for (const { entry: { from, action, to, external }, source } of interfaceEvidence.values()) {
    addSummary('s4', `interface-${++index}`, external ? 'Recorded external interface' : 'Recorded architecture interaction', `${from} → ${to} · ${action}`.slice(0, 16000), [source]);
  }
  return rowsBySection;
}
