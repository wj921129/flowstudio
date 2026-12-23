import { useRef, useCallback } from 'react';

export function useSecretTrigger(
  onTrigger: () => void,
  requiredClicks = 5,
  windowMs = 2000,
): () => void {
  const clicksRef = useRef<number[]>([]);

  return useCallback(() => {
    const now = Date.now();
    const recent = clicksRef.current.filter((ts) => now - ts <= windowMs);
    recent.push(now);
    if (recent.length >= requiredClicks) {
      clicksRef.current = [];
      onTrigger();
    } else {
      clicksRef.current = recent;
    }
  }, [onTrigger, requiredClicks, windowMs]);
}
