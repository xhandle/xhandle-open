import React, { useId, useRef, useState } from 'react';
import { ActivitiesButton, useActivityCenter } from '../../../components/activity/ActivityCenter';
import { newId } from './artifactModel';

export function useDesignSaveActivity() {
  const activities = useActivityCenter({ optional: true });
  const running = useRef(false);
  const [progress, setProgress] = useState(null);
  const run = async ({ title, name }, operation) => {
    if (running.current) return;
    running.current = true;
    let settled = false;
    const id = `design-save:${newId()}`;
    activities?.startActivity(id, { title, message: name });
    const report = ({ stage, progressLabel, step = 0, total = 0 }) => {
      if (settled) return;
      setProgress({ stage, progressLabel });
      activities?.updateActivity(id, { statusLabel: stage, progressLabel, step, total });
    };
    report({ stage: 'Preparing to save' });
    try {
      const result = await operation(report);
      activities?.updateActivity(id, { statusLabel: undefined, progressLabel: undefined });
      activities?.finishActivity(id, 'success', `${name} saved.`);
      return result;
    } catch (error) {
      activities?.updateActivity(id, { statusLabel: undefined, progressLabel: undefined });
      activities?.finishActivity(id, 'error', error.message);
      throw error;
    } finally {
      settled = true;
      running.current = false;
      setProgress(null);
    }
  };
  return { run, progress, hasActivities: !!activities };
}

export function DesignSaveProgress({ save }) {
  const dropdownId = useId();
  if (!save.progress) return null;
  const { stage, progressLabel } = save.progress;
  return <div className="artifact-actions">
    <span role="status">{stage}{progressLabel ? ` · ${progressLabel}` : ''}</span>
    {save.hasActivities && <ActivitiesButton dropdownId={dropdownId} />}
  </div>;
}
