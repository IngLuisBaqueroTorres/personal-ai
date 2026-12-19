import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  getRuntimePlatform,
  loadUiPreferences,
  setAllWindowsOpacity,
} from "../services/preferences";
import WindowControls from "./WindowControls";
import "./MolecularSettingsWindow.css";
import MolecularAppearance from "./MolecularAppearance";
import { useMolecularPreferences } from "../hooks/useMolecularPreferences";

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}


export default function MolecularSettingsWindow() {
  const {
    color,
    electronDensity,
    molecularViewSize,
    isMolecularActive,
    isLoading,
    isSaving,
    isDensitySaving,
    isViewSizeSaving,
    error,
    saved,
    applyColor,
    previewElectronDensity,
    saveElectronDensity,
    previewMolecularViewSize,
    saveMolecularViewSize,
  } = useMolecularPreferences();

  const [opacity, setOpacity] = useState(0.9);
  const [platform, setPlatform] = useState("");
  const [windowError, setWindowError] = useState("");

  useEffect(() => {
    let mounted = true;
    let unlistenOpacity: (() => void) | undefined;

    void listen<number>("window-opacity-updated", ({ payload }) => {
      if (mounted) setOpacity(payload);
    }).then((unlisten) => {
      if (mounted) {
        unlistenOpacity = unlisten;
      } else {
        unlisten();
      }
    }).catch((listenError: unknown) => {
      if (mounted) {
        setWindowError(`No se pudo sincronizar la opacidad: ${describeError(listenError)}`);
      }
    });

    async function loadWindowPreferences() {
      try {
        const [preferences, currentPlatform] = await Promise.all([
          loadUiPreferences(),
          getRuntimePlatform(),
        ]);

        if (!mounted) return;

        setOpacity(preferences.opacity);
        setPlatform(currentPlatform);

        if (currentPlatform === "windows") {
          try {
            await setAllWindowsOpacity(preferences.opacity);
          } catch (opacityError) {
            if (mounted) {
              setWindowError(`No se pudo aplicar la opacidad: ${describeError(opacityError)}`);
            }
          }
        }
      } catch (loadError) {
        if (mounted) {
          setWindowError(`No se pudieron cargar las preferencias de ventana: ${describeError(loadError)}`);
        }
      }
    }

    void loadWindowPreferences();

    return () => {
      mounted = false;
      unlistenOpacity?.();
    };
  }, []);

  return (
    <main
      className="molecular-settings-window"
      style={{ opacity: platform === "windows" ? 1 : opacity }}
    >
      <header className="molecular-settings-titlebar" data-tauri-drag-region>
        <div className="settings-titlebar-brand" data-tauri-drag-region>
          <span
            className="settings-titlebar-mark settings-titlebar-drag"
            title="Mantén y arrastra para mover la ventana"
            aria-label="Mantén y arrastra para mover la ventana"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              void invoke("start_window_dragging").catch((dragError: unknown) => {
                setWindowError(`No se pudo mover la ventana: ${describeError(dragError)}`);
              });
            }}
          >
            ✳
          </span>
          <span data-tauri-drag-region>CONFIGURACIÓN MOLECULAR</span>
        </div>
        <WindowControls onError={setWindowError} />
      </header>

      {windowError && (
        <div className="settings-window-error" role="alert">
          {windowError}
        </div>
      )}

      <div className="molecular-settings-content">
        <MolecularAppearance
          color={color}
          electronDensity={electronDensity}
          molecularViewSize={molecularViewSize}
          isMolecularActive={isMolecularActive}
          isLoading={isLoading}
          isSaving={isSaving}
          isDensitySaving={isDensitySaving}
          isViewSizeSaving={isViewSizeSaving}
          onApplyColor={(nextColor) => void applyColor(nextColor)}
          onPreviewElectronDensity={previewElectronDensity}
          onSaveElectronDensity={() => void saveElectronDensity()}
          onPreviewMolecularViewSize={previewMolecularViewSize}
          onSaveMolecularViewSize={() => void saveMolecularViewSize()}
        />

        <div className="molecular-settings-feedback" aria-live="polite">
          {isLoading && <span>Cargando preferencias…</span>}
          {isSaving && <span>Aplicando color…</span>}
          {isDensitySaving && <span>Guardando cantidad…</span>}
          {isViewSizeSaving && <span>Guardando tamaño molecular…</span>}
          {saved && !isSaving && (
            <span className="color-saved">Cambios guardados y aplicados.</span>
          )}
          {error && <span className="color-error" role="alert">{error}</span>}
        </div>

        <footer className="molecular-settings-footer">
          <span>Los cambios se aplican al instante.</span>
          <span className="settings-window-glow" />
        </footer>
      </div>
    </main>
  );
}

