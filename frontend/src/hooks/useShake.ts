import { useCallback, useRef } from 'react';

/**
 * Rung ngang một phần tử để báo thao tác sai (quét vân tay không khớp).
 * Bật "giảm chuyển động" thì nhấp nháy tại chỗ thay cho rung.
 */
export function useShake<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);

  const shake = useCallback(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    ref.current?.animate?.(
      reduced
        ? { opacity: [1, 0.35, 1, 0.35, 1] }
        : { transform: [0, -10, 10, -8, 8, -4, 4, 0].map((x) => `translateX(${x}px)`) },
      { duration: reduced ? 600 : 450, easing: 'ease-out' }
    );
  }, []);

  return { ref, shake };
}
