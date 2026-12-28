import { sha256 } from 'hash.js';
import { ARCHITECTURE_STAGE, FOLLOW_ON_STAGE, architectureFollowOnStages } from './architectureFollowOnStages';

const storageKey = scope => `xhandle:architecture-follow-on:v1:${scope}`;
// Older architecture records can have large inline revisions. Keep the run
// plan small even when it points at one of those records.
export const architectureFollowOnIdentity = identity => identity && sha256().update(identity).digest('hex');

export function readArchitectureFollowOnCheckpoint(scope, storage = localStorage) {
  if (!scope) return null;
  try {
    const value = JSON.parse(storage.getItem(storageKey(scope)) || 'null');
    return value?.id && value.options && value.completed && !value.finished ? value : null;
  } catch { return null; }
}

export function startArchitectureFollowOnCheckpoint(scope, input, storage = localStorage) {
  const checkpoint = { ...input, id: crypto.randomUUID(), completed: {} };
  storage.setItem(storageKey(scope), JSON.stringify(checkpoint));
  return checkpoint;
}

export function saveArchitectureFollowOnCheckpoint(scope, checkpoint, storage = localStorage) {
  if (readArchitectureFollowOnCheckpoint(scope, storage)?.id !== checkpoint.id) {
    throw new Error('This end-to-end run was replaced. Reopen the project to continue.');
  }
  storage.setItem(storageKey(scope), JSON.stringify(checkpoint));
}

export function clearArchitectureFollowOnCheckpoint(scope, storage = localStorage) {
  storage.removeItem(storageKey(scope));
}

export function architectureFollowOnStatus(scope, checkpoint) {
  const stages = architectureFollowOnStages(checkpoint.options);
  const completedStages = checkpoint.identity
    ? 1 + stages.filter(stage => Object.hasOwn(checkpoint.completed, stage)).length : 0;
  return {
    scope, runId: checkpoint.id, stages: [ARCHITECTURE_STAGE, ...stages], completedStages,
    state: 'canceled', message: 'End-to-end progress saved.',
    safetySaved: !!checkpoint.completed[FOLLOW_ON_STAGE.safety],
    engineeringProjectId: checkpoint.engineeringProjectId,
  };
}
