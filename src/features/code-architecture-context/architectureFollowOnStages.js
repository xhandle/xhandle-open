export const ARCHITECTURE_STAGE = 'Architecture Analysis';

export const FOLLOW_ON_STAGE = {
  safety: 'Safety analysis',
  software: 'Software Requirements',
  system: 'System Requirements',
  engineeringArtifacts: 'Systems Engineering Artifacts',
};

export function architectureFollowOnStages({ safety, software, system, engineeringArtifacts } = {}) {
  return [
    safety && FOLLOW_ON_STAGE.safety,
    (software || system || engineeringArtifacts) && FOLLOW_ON_STAGE.software,
    (system || engineeringArtifacts) && FOLLOW_ON_STAGE.system,
    engineeringArtifacts && FOLLOW_ON_STAGE.engineeringArtifacts,
  ].filter(Boolean);
}
