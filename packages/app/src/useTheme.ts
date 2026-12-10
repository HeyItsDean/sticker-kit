import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { applyTheme, deviceIsDark, loadChoice, saveChoice, type ThemeChoice } from './theme';
import { findTheme, type Theme } from './themes';

/** The saved theme choice. Changes apply straight away, follow the device when asked to, and sync between windows. */
export function useTheme(): readonly [ThemeChoice, (change: Partial<ThemeChoice>) => void, Theme] {
  const [choice, setChoice] = useState<ThemeChoice>(() => loadChoice());
  const [dark, setDark] = useState(deviceIsDark);
  const [theme, setTheme] = useState<Theme>(() => findTheme(choice.light, 'light'));

  useLayoutEffect(() => setTheme(applyTheme(choice, dark)), [choice, dark]);

  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setDark(query.matches);
    query.addEventListener('change', change);
    // Another window (the extension's panel and its tab, say) changed the theme.
    const storage = () => setChoice(loadChoice());
    addEventListener('storage', storage);
    return () => {
      query.removeEventListener('change', change);
      removeEventListener('storage', storage);
    };
  }, []);

  const update = useCallback((change: Partial<ThemeChoice>) => {
    setChoice((current) => {
      const next = { ...current, ...change };
      saveChoice(next);
      return next;
    });
  }, []);

  return [choice, update, theme] as const;
}
