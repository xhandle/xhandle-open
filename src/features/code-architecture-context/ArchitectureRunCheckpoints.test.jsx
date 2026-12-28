import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server.node';
import ArchitectureRunCheckpoints from './ArchitectureRunCheckpoints';
import { ARCHITECTURE_STAGE, architectureFollowOnStages } from './architectureFollowOnStages';

function render(options, completedStages, state) {
  const stages = [ARCHITECTURE_STAGE, ...architectureFollowOnStages(options)];
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ArchitectureRunCheckpoints {...{ stages, completedStages, state }} />);
  return [...host.querySelectorAll('li')];
}

test('shows only selected stages and their required predecessors', () => {
  expect(render({ safety: true }, 0, 'running').map(item => item.textContent)).toEqual([
    'Architecture Analysis (In progress)', 'Hazard Analysis (Pending)',
  ]);
  expect(render({ engineeringArtifacts: true }, 1, 'running').map(item => item.textContent)).toEqual([
    'Architecture Analysis (Completed)', 'Software Requirements (In progress)', 'System Requirements (Pending)',
    'Systems Engineering Artifacts (Pending)',
  ]);
});

test('advances the pulse and marks only saved stages complete', () => {
  const options = { safety: true, engineeringArtifacts: true };
  const items = render(options, 2, 'running');
  expect(items.map(item => item.textContent)).toEqual([
    'Architecture Analysis (Completed)', 'Hazard Analysis (Completed)', 'Software Requirements (In progress)',
    'System Requirements (Pending)', 'Systems Engineering Artifacts (Pending)',
  ]);
  expect(items.filter(item => item.querySelector('[class*="animate-ping"]'))).toEqual([items[2]]);
  expect(items[2].getAttribute('aria-current')).toBe('step');
  expect(items.filter(item => item.querySelector('.bg-emerald-700'))).toEqual(items.slice(0, 2));
  expect(render(options, 5, 'complete').every(item => item.querySelector('.bg-emerald-700'))).toBe(true);
});

test.each([['canceled', 'Stopped'], ['error', 'Failed']])('keeps later stages pending when the run is %s', (state, label) => {
  const items = render({ safety: true, system: true }, 2, state);
  expect(items[2].textContent).toBe(`Software Requirements (${label})`);
  expect(items[3].textContent).toBe('System Requirements (Pending)');
  expect(items.some(item => item.querySelector('[class*="animate-ping"]') || item.hasAttribute('aria-current'))).toBe(false);
});
