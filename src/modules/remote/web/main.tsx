import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-700.css";
import "@/styles/globals.css";
import "./remote.css";

import { startAppearance } from "@/modules/remote/web/lib/appearance";
import { backStack } from "@/modules/remote/web/lib/back";
import { desktopFromHash, tokenFromHash } from "@/modules/remote/web/lib/view";
import { RemoteApp } from "@/modules/remote/web/RemoteApp";
import ReactDOM from "react-dom/client";

const STORAGE_KEY = "terax-remote-token";
const DESKTOP_KEY = "terax-remote-desktop";

function stored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Without storage the value still lives for this page load.
  }
}

/**
 * The shell app passes the device token (and which desktop this is) in the
 * fragment, which never reaches a server or a log. Keep them for reloads and
 * take them out of the address.
 */
function takeFragment(): { token: string | null; desktopId: string | null } {
  const hash = window.location.hash;
  const token = tokenFromHash(hash);
  const desktopId = desktopFromHash(hash);
  if (desktopId) keep(DESKTOP_KEY, desktopId);
  if (!token)
    return {
      token: stored(STORAGE_KEY),
      desktopId: desktopId ?? stored(DESKTOP_KEY),
    };
  keep(STORAGE_KEY, token);
  window.history.replaceState(null, "", window.location.pathname);
  return { token, desktopId: desktopId ?? stored(DESKTOP_KEY) };
}

/**
 * Asked by the Android shell when the system back button is pressed: the
 * open modal, sheet or Reader closes first, then the page returns to Flow,
 * and only from Flow does it answer false so the shell leaves the desktop.
 */
(window as Window & { teraxBack?: () => boolean }).teraxBack = () =>
  backStack.press();

// The theme the companion app chose, or the desktop's default dark theme.
// Agent Flow draws with the same theme variables.
startAppearance();

const { token, desktopId } = takeFragment();
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <RemoteApp token={token} desktopId={desktopId} />,
);
