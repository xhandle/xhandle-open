import React, { forwardRef, useRef } from 'react';
import NativeArchitectureDiagram from './NativeArchitectureDiagram';
import { codeArchitectureCanvas } from './codeArchitectureCanvas';
import { codeCsciOverviewCanvas } from './codeCsciOverviewCanvas';

export default forwardRef(function NativeCodeArchitectureDiagram({ diagram, focusId, onSelect, ...props }, ref) {
  // Metadata refreshes must not recreate private storage or reset the user's view.
  const cache = useRef(null);
  const identity = diagram.diagramHash ? `${diagram.id}:${diagram.diagramHash}:${diagram.summaryVersion || ""}` : diagram;
  if (cache.current?.identity !== identity) {
    const adapt = diagram.snapshot.csciOverview ? codeCsciOverviewCanvas : codeArchitectureCanvas;
    cache.current = { identity, ...adapt(diagram) };
  }
  const adapted = cache.current;
  const edge = diagram.snapshot.edges.find(item => item.id === focusId || diagram.displayOwners?.[item.id] === focusId);
  const focus = adapted.sourceNodes.get(focusId) || (adapted.diagram.snapshot.edges.some(item => item.id === edge?.id) ? edge.id : edge?.relationships?.[0]?.id || edge?.id) || focusId;
  return <NativeArchitectureDiagram key={diagram.diagramHash || diagram.id} ref={ref} diagram={adapted.diagram}
    focusId={focus} onSelect={id => onSelect?.(adapted.nodeSources.get(id) || id)} {...props} />;
});
