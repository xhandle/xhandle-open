import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './activeProjects.css';

export const activityArea = workspace => ({ 'continuous-assurance': 'Continuous Assurance', 'code-architecture': 'Code architecture', projects: 'Projects', design: 'Design Management' }[workspace] || 'Workspace');
export function activeProjectEntries(activities) {
  const projects = new Map();
  for (const [id, activity] of activities) {
    if (activity.status !== 'running' || !activity.project?.id) continue;
    const key = JSON.stringify([activity.project.workspace, activity.project.id]);
    if (!projects.has(key)) projects.set(key, { key, project: activity.project, activities: [] });
    projects.get(key).activities.push({ ...activity, id });
  }
  return [...projects.values()].sort((a, b) => a.project.name.localeCompare(b.project.name));
}

export default function ActiveProjectsModal({ projects, onClose, onOpen }) {
  const panel = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current.querySelector('button').focus();
    const key = event => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const items = [...panel.current.querySelectorAll('button:not(:disabled)')];
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus(); };
  }, [onClose]);
  return createPortal(<div className="active-projects-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={panel} className="active-projects-dialog" role="dialog" aria-modal="true" aria-label="Active projects">
      <header><strong>Active projects <span>({projects.length})</span></strong><button aria-label="Close active projects" onClick={onClose}>×</button></header>
      <div className="active-projects-scroll"><table><thead><tr><th>Project</th><th>Area</th><th>Activity</th><th>Progress</th></tr></thead><tbody>
        {projects.map(row => <tr key={row.key}><td><button className="active-project-link" onClick={() => onOpen(row.project)}>{row.project.name}</button></td><td>{activityArea(row.project.workspace)}</td><td>{row.activities.map(a => <div key={a.id}><strong>{a.title}</strong>{a.message && <p className="active-project-detail">{a.message}</p>}</div>)}</td><td>{row.activities.map(a => <div key={a.id}>{a.statusLabel || 'Working…'}{!a.indeterminate && a.total > 0 && ` · ${Math.min(100, Math.round((a.step || 0) / a.total * 100))}%`}{a.progressLabel && <p className="active-project-detail">{a.progressLabel}</p>}</div>)}</td></tr>)}
        {!projects.length && <tr><td colSpan={4}>No projects currently running.</td></tr>}
      </tbody></table></div>
    </section>
  </div>, document.body);
}
