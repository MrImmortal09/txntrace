import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, View } from 'react-native';

/**
 * A view's size, for drawing to fit. Read directly as the view mounts as well
 * as from onLayout: a launch where that event never came left charts blank.
 */
export const useSize = () => {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const update = useCallback((width: number, height: number) => {
    if (width > 0) setSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  useLayoutEffect(() => {
    // Not there under the test renderer.
    const box = ref.current?.getBoundingClientRect?.();
    if (box) update(box.width, box.height);
  }, [update]);

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => update(e.nativeEvent.layout.width, e.nativeEvent.layout.height),
    [update]
  );
  return { ref, onLayout, ...size };
};
