import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

export type Theme = 'dark' | 'light';

export interface ThemeContextType {
  theme: Theme;
  isDark: boolean;
  toggleTheme: (event?: React.MouseEvent) => void;
  setTheme: (theme: Theme) => void;
}

const THEME_SESSION_KEY = 'qk7_theme_session';

const syncThemeToDOM = (newTheme: Theme): void => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const body = document.body;
  const isDarkTheme = newTheme === 'dark';

  root.classList.toggle('dark', isDarkTheme);
  root.classList.toggle('light', !isDarkTheme);
  root.setAttribute('data-theme', newTheme);
  root.style.colorScheme = newTheme;

  if (body) {
    body.classList.toggle('dark', isDarkTheme);
    body.classList.toggle('light', !isDarkTheme);
  }
};

const persistSessionTheme = (newTheme: Theme): void => {
  try {
    sessionStorage.setItem(THEME_SESSION_KEY, newTheme);
  } catch (e) {
    // ignore
  }
};

export const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === 'undefined') return 'light';
    try {
      // Dọn khóa localStorage cũ: mỗi lần truy cập mới hoặc khởi chạy hệ thống luôn mặc định Light Mode
      localStorage.removeItem('qk7_theme');
      localStorage.removeItem('qk7_theme_default_light_v1');

      const stored = sessionStorage.getItem(THEME_SESSION_KEY);
      if (stored === 'dark' || stored === 'light') return stored;
    } catch (e) {
      // ignore
    }
    // Mặc định khởi động vào Light Mode cho QK7 DataHub
    return 'light';
  });

  // Update state, session storage, and DOM
  const setTheme = useCallback((newTheme: Theme) => {
    setThemeState(newTheme);
    persistSessionTheme(newTheme);
    syncThemeToDOM(newTheme);
  }, []);

  // Sync theme to DOM on mount / state updates
  useEffect(() => {
    syncThemeToDOM(theme);
  }, [theme]);

  // <!-- Lucian UX/UI Prompt #219 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#219 -->
  // Toggle with Circular-reveal animated transition
  const toggleTheme = useCallback(
    (event?: React.MouseEvent) => {
      const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';

      // Check View Transitions API support
      const hasViewTransitions =
        typeof document !== 'undefined' &&
        'startViewTransition' in document &&
        typeof (document as any).startViewTransition === 'function' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (hasViewTransitions) {
        const root = document.documentElement;
        // Tọa độ tâm vòng tròn (--cx, --cy) tính toán chính xác từ getBoundingClientRect() của nút bấm
        const cxVar = root.style.getPropertyValue('--cx');
        const cyVar = root.style.getPropertyValue('--cy');
        const x = cxVar ? parseFloat(cxVar) : (event?.clientX ?? window.innerWidth - 60);
        const y = cyVar ? parseFloat(cyVar) : (event?.clientY ?? 32);

        try {
          const transition = (document as any).startViewTransition(() => {
            setTheme(nextTheme);
          });

          if (transition && transition.ready) {
            transition.ready
              .then(() => {
                // Hiệu ứng lan tỏa hình tròn (clip-path: circle) từ 0px ra 150vmax phủ kín toàn màn hình
                document.documentElement.animate(
                  {
                    clipPath: [
                      `circle(0px at ${x}px ${y}px)`,
                      `circle(150vmax at ${x}px ${y}px)`
                    ]
                  },
                  {
                    duration: 700,
                    easing: 'cubic-bezier(.65, 0, .35, 1)',
                    pseudoElement: '::view-transition-new(root)'
                  }
                );
              })
              .catch(() => {
                setTheme(nextTheme);
              });
          }
          return;
        } catch (e) {
          // Fall through to standard transition
        }
      }

      // Smooth CSS transition fallback
      document.documentElement.classList.add('theme-transition');
      setTheme(nextTheme);
      setTimeout(() => {
        document.documentElement.classList.remove('theme-transition');
      }, 400);
    },
    [theme, setTheme]
  );

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isDark: theme === 'dark',
        toggleTheme,
        setTheme
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    // Resilient fallback when component is rendered without ThemeProvider
    const isDark =
      typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false;
    return {
      theme: isDark ? 'dark' : 'light',
      isDark,
      toggleTheme: () => {
        const next = isDark ? 'light' : 'dark';
        syncThemeToDOM(next);
        persistSessionTheme(next);
      },
      setTheme: (newTheme) => {
        syncThemeToDOM(newTheme);
        persistSessionTheme(newTheme);
      }
    };
  }
  return context;
};
