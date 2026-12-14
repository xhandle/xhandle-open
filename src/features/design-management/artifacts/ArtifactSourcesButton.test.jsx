import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ArtifactSourcesButton from './ArtifactSourcesButton';

jest.mock('./ArchitectureDiagramView', () => ({ ArchitectureEvidence: ({ source }) => <p>{source?.text || 'Source unavailable'}</p> }));
jest.mock('lucide-react', () => ({ Link2: () => <svg aria-hidden="true" /> }));
let host, root;
beforeEach(() => { global.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

test('discreet sources icon opens a scrollable table, keeps evidence on demand, and restores focus on Escape', async () => {
  const sources = Array.from({ length: 55 }, (_, i) => ({ id: `source-${i}`, title: `Synthetic source ${i}`, sourceType: 'artifact-object', revision: 2, text: `Saved evidence ${i}` }));
  await act(async () => root.render(<ArtifactSourcesButton sources={sources} label="Command response" />));
  const trigger = host.querySelector('button');
  expect(host.querySelector('details')).toBeNull();
  expect(host.textContent).toBe('');
  trigger.focus();
  await act(async () => trigger.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.getAttribute('aria-label')).toBe('Sources — Command response');
  expect(dialog.querySelectorAll('thead th[scope="col"]')).toHaveLength(4);
  expect(dialog.querySelectorAll('tbody tr')).toHaveLength(55);
  expect(dialog.querySelector('[aria-label="Source table pages"]')).toBeNull();
  expect(dialog.textContent).not.toContain('Saved evidence');
  const input = dialog.querySelector('input');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'source 54'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(dialog.querySelectorAll('tbody tr')).toHaveLength(1);
  await act(async () => dialog.querySelector('[aria-label="View source Synthetic source 54"]').click());
  expect(dialog.textContent).toContain('Saved evidence 54');
  await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent.includes('Back to sources')).click());
  expect(dialog.querySelector('input').value).toBe('source 54');
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test('architecture navigation remains available from the sources table and closes the modal', async () => {
  const onOpenDiagram = jest.fn();
  await act(async () => root.render(<ArtifactSourcesButton sources={[{ id: 'edge', title: 'Synthetic exchange', sourceType: 'architecture-element', diagramId: 'diagram', elementId: 'element' }]} onOpenDiagram={onOpenDiagram} />));
  await act(async () => host.querySelector('button').click());
  await act(async () => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === 'Diagram').click());
  expect(onOpenDiagram).toHaveBeenCalledWith({ sourceId: 'edge', diagramId: 'diagram', elementId: 'element' });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
