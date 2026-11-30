import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-700.css";
import "@/styles/globals.css";
import "./remote.css";

import ReactDOM from "react-dom/client";
import { applyTheme } from "@/modules/theme/applyTheme";
import { getDefaultTheme } from "@/modules/theme/themes";
import { tokenFromHash } from "./lib/view";
import { RemoteApp } from "./RemoteApp";

const STORAGE_KEY = "terax-remote-token";

function stored(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The shell app passes the device token in the fragment, which never reaches
 * a server or a log. Keep it for reloads and take it out of the address.
 */
function takeToken(): string | null {
  const fromHash = tokenFromHash(window.location.hash);
  if (!fromHash) return stored();
  try {
    sessionStorage.setItem(STORAGE_KEY, fromHash);
  } catch {
    // Without storage the token still lives for this page load.
  }
  window.history.replaceState(null, "", window.location.pathname);
  return fromHash;
}

// Agent Flow draws with the desktop's theme variables.
document.documentElement.classList.add("dark");
applyTheme(getDefaultTheme(), "dark");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <RemoteApp token={takeToken()} />,
);
