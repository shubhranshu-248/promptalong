import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { currentTheme, onThemeChange } from './theme';

/** Loaded only inside the Android app: links, the back button and the colour of the system bars. */
export function startNativeApp(router: {
  navigate: (path: string) => unknown;
  state: { location: { pathname: string } };
}): void {
  const open = (link: string | undefined) => {
    if (!link) return;
    try {
      const url = new URL(link);
      const path = `${url.pathname}${url.search}`;
      if (url.origin === __SITE_URL__ && path !== router.state.location.pathname) {
        void router.navigate(path);
      }
    } catch {
      // not a link
    }
  };
  void App.addListener('appUrlOpen', ({ url }) => {
    open(url);
  });
  void App.getLaunchUrl().then((launch) => {
    open(launch?.url);
  });

  void App.addListener('backButton', ({ canGoBack }) => {
    // back closes what is open on top first, like Escape does
    const top =
      document.querySelector('[role="dialog"], [role="menu"]') ??
      // (on a tablet the same panels are part of the page)
      [...document.querySelectorAll('[data-drawer="open"]')].find(
        (el) => getComputedStyle(el).position === 'fixed',
      );
    if (top) {
      const target = top.contains(document.activeElement) ? document.activeElement : top;
      target?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    } else if (canGoBack && router.state.location.pathname !== '/') window.history.back();
    else void App.minimizeApp();
  });

  const bars = () => {
    void SystemBars.setStyle({
      style: currentTheme() === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
  };
  bars();
  onThemeChange(bars);
}
