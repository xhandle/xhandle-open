import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import StageProgress, { duration } from './StageProgress';

function display(overrides) {
  const stats = { phase: 'Source extraction', phases: { Preparation: 45, 'Source extraction': 72051 },
    details: { 'Source extraction': { completed: 7, total: 20, unit: 'files' } }, ...overrides };
  return renderToStaticMarkup(<StageProgress stats={stats}/>);
}

test('shows only measured progress, all seven stages and elapsed time', () => {
  const html = display();
  expect(html.match(/<li /g)).toHaveLength(7);
  expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  expect(html).toContain('7 of 20 files · 35%');
  expect(html).toContain('00:01:12');
  expect(duration(3673000)).toBe('01:01:13');
  expect(html.match(/Pending/g)).toHaveLength(5);
});

test('a stopped validation is not marked complete and a reused model skips extraction', () => {
  const html = display({ phase: 'Validation', outcome: 'Stopped', reuse: true, details: {} });
  expect(html).toContain('Stopped');
  expect(html.match(/Skipped/g)).toHaveLength(4);
  expect(html).not.toContain('aria-current');
  expect(html).not.toContain('<progress');
});
