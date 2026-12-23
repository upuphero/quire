import { useEffect } from "react";
import {
  getActiveVault,
  getCurrentAppVersion,
  isTauriRuntime,
} from "@/lib/tauriApi";
import { checkForGitHubUpdate } from "@/lib/updater";
import { useUiStore } from "@/stores/uiStore";
import { StudioView } from "@/views/StudioView";
import { WelcomeVaultView } from "@/views/WelcomeVaultView";

export function App() {
  const activeVault = useUiStore((s) => s.activeVault);
  const setVault = useUiStore((s) => s.setVault);
  const setAppVersion = useUiStore((s) => s.setAppVersion);
  const setUpdateInfo = useUiStore((s) => s.setUpdateInfo);

  useEffect(() => {
    if (isTauriRuntime()) {
      getActiveVault()
        .then((vault) => {
          if (vault) setVault(vault);
        })
        .catch(() => {});
    }

    // Silent one-shot startup check against GitHub Releases latest API
    let cancelled = false;
    getCurrentAppVersion().then(async (ver) => {
      if (cancelled) return;
      setAppVersion(ver);
      const info = await checkForGitHubUpdate(ver);
      if (!cancelled && info) {
        setUpdateInfo(info);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [setAppVersion, setUpdateInfo, setVault]);

  if (!activeVault) {
    return <WelcomeVaultView onVaultMounted={setVault} />;
  }

  return <StudioView />;
}
