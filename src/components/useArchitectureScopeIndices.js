import {useEffect, useState} from 'react';
import {scanArchitectureScopes} from './architectureSceneScope';

export default function useArchitectureScopeIndices(rows, scope) {
  const [scan, setScan] = useState(null);
  useEffect(() => {
    if (scope == null) {
      setScan(null);
      return;
    }
    const controller = new AbortController();
    scanArchitectureScopes(rows, {scope, signal: controller.signal}).then(indices => {
      if (indices && !controller.signal.aborted) setScan({rows, scope, indices});
    });
    return () => controller.abort();
  }, [rows, scope]);
  return scan?.rows === rows && scan.scope === scope ? scan.indices : null;
}
