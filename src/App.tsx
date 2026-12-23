import { useEffect } from "react";
import { getActiveVault, isTauriRuntime } from "@/lib/tauriApi";
import { useUiStore } from "@/stores/uiStore";
import { StudioView } from "@/views/StudioView";
import { WelcomeVaultView } from "@/views/WelcomeVaultView";

export function App() {
  const activeVault = useUiStore((s) => s.activeVault);
  const setVault = useUiStore((s) => s.setVault);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    getActiveVault()
      .then((vault) => {
        if (vault) setVault(vault);
      })
      .catch(() => {});
  }, [setVault]);

  if (!activeVault) {
    return <WelcomeVaultView onVaultMounted={setVault} />;
  }

  return <StudioView />;
}
