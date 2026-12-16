import { useEffect, useState } from 'react';
import type { ResolvedTheme } from '../components/theme';

export function useResolvedTheme(choice: 'system' | 'ink' | 'paper'): ResolvedTheme {
  const query = '(prefers-color-scheme: light)';
  const [systemLight, setSystemLight] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const onChange = () => setSystemLight(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  const theme: ResolvedTheme = choice === 'system' ? (systemLight ? 'paper' : 'ink') : choice;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'ink' ? '#11100e' : '#efe9dc');
  }, [theme]);
  return theme;
}
