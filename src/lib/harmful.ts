import { useEffect, useState } from 'react';
import type { OptimizationId } from '../../shared/types';
import { api } from './api';

/** TWECD changes the Regression Finder proved lower FPS on this PC: never included in one-click "apply all". */
export function useHarmful(): OptimizationId[] {
  const [ids, setIds] = useState<OptimizationId[]>([]);
  useEffect(() => {
    api().expList().then((r) => setIds(r.states
      .filter((s) => s.id.startsWith('revert:') && s.id !== 'revert:all' && s.verdict?.status === 'improved' && s.restored)
      .map((s) => s.id.slice('revert:'.length) as OptimizationId))).catch(() => undefined);
  }, []);
  return ids;
}
