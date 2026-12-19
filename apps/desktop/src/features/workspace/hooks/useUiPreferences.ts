import { useEffect, useRef, useState } from "react";
import {
  loadUiPreferences,
  saveUiPreference,
  setAllWindowsOpacity,
  setMolecularWindowTransparency,
  setWindowShadow,
  setWorkspaceWindowSize,
  getRuntimePlatform,
  type UiPreferences,
  type WorkspaceView,
} from "../services/preferences";
import { emit, listen } from "@tauri-apps/api/event";
import { defaultMolecularColor } from "../molecularPalettes";
import { defaultElectronDensity } from "../molecularParticles";
import { defaultMolecularViewSize } from "../molecularViewSize";

const initialPreferences: UiPreferences = {
  activeView: "main",
  opacity: 0.9,
  molecularColor: defaultMolecularColor,
  molecularElectronDensity: defaultElectronDensity,
  molecularViewSize: defaultMolecularViewSize,
};

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function useUiPreferences() {
  const [preferences, setPreferences] = useState(initialPreferences);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [platform, setPlatform] = useState("");
  const savedOpacityRef = useRef(initialPreferences.opacity);
  const opacityPreviewSequenceRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    const unlistenFunctions: Array<() => void> = [];

    async function initialize() {
      try {
        const [saved, currentPlatform] = await Promise.all([
          loadUiPreferences(),
          getRuntimePlatform(),
        ]);
        if (saved.activeView === "molecular") {
          await setMolecularWindowTransparency();
        }
        await Promise.all([
          setAllWindowsOpacity(saved.opacity),
          setWindowShadow(saved.activeView !== "molecular"),
        ]);
        await setWorkspaceWindowSize(saved.activeView, saved.molecularViewSize);
        if (mounted) {
          setPreferences(saved);
          savedOpacityRef.current = saved.opacity;
          setPlatform(currentPlatform);
        }
      } catch (loadError) {
        if (mounted) setError(`No se pudo cargar la configuración: ${describeError(loadError)}`);
      } finally {
        if (mounted) setIsLoading(false);
      }
    }

    void initialize();
    const updateDensity = (density: number) => {
      if (!Number.isInteger(density) || density < 0 || density > 100) {
        setError("Se recibió una densidad molecular no válida.");
        return;
      }
      setPreferences((current) => ({ ...current, molecularElectronDensity: density }));
    };
    const updateMolecularViewSize = (size: number) => {
      if (!Number.isInteger(size) || size < 0 || size > 100) {
        setError("Se recibió un tamaño molecular no válido.");
        return;
      }
      setPreferences((current) => ({ ...current, molecularViewSize: size }));
    };
    const registerListener = <T,>(
      eventName: string,
      update: (payload: T) => void,
      description: string,
    ) => {
      void listen<T>(eventName, ({ payload }) => {
        if (mounted) update(payload);
      }).then((unlisten) => {
        if (mounted) {
          unlistenFunctions.push(unlisten);
        } else {
          unlisten();
        }
      }).catch((listenError: unknown) => {
        if (mounted) setError(`No se pudo sincronizar ${description}: ${describeError(listenError)}`);
      });
    };

    registerListener<string>(
      "molecular-color-updated",
      (molecularColor) => setPreferences((current) => ({ ...current, molecularColor })),
      "el color molecular",
    );
    registerListener<number>("molecular-electron-density-preview", updateDensity, "la densidad molecular");
    registerListener<number>("molecular-electron-density-updated", updateDensity, "la densidad molecular");
    registerListener<number>(
      "molecular-view-size-preview",
      updateMolecularViewSize,
      "el tamaño de la vista molecular",
    );
    registerListener<number>(
      "molecular-view-size-updated",
      updateMolecularViewSize,
      "el tamaño de la vista molecular",
    );

    return () => {
      mounted = false;
      unlistenFunctions.forEach((unlisten) => unlisten());
    };
  }, []);

  async function changeView(activeView: WorkspaceView) {
    if (isSaving) return;
    setIsSaving(true);
    const previousView = preferences.activeView;
    try {
      await setWorkspaceWindowSize(activeView, preferences.molecularViewSize);
      if (activeView === "molecular") {
        await setMolecularWindowTransparency();
      }
      await Promise.all([
        setAllWindowsOpacity(preferences.opacity),
        setWindowShadow(activeView !== "molecular"),
      ]);
      await saveUiPreference("activeView", activeView);
      setPreferences((current) => ({ ...current, activeView }));
      setError("");
      void emit("workspace-view-updated", activeView).catch((emitError: unknown) => {
        setError(`No se pudo sincronizar la vista molecular: ${describeError(emitError)}`);
      });
    } catch (saveError) {
      try {
        await setWorkspaceWindowSize(previousView, preferences.molecularViewSize);
        if (previousView === "molecular") {
          await setMolecularWindowTransparency();
        }
        await Promise.all([
          setAllWindowsOpacity(preferences.opacity),
          setWindowShadow(previousView !== "molecular"),
        ]);
      } catch (restoreError) {
        setError(
          `No se pudo cambiar la vista y tampoco restaurarla: ${describeError(restoreError)}`,
        );
        setIsSaving(false);
        return;
      }
      setError(`No se pudo guardar la vista: ${describeError(saveError)}`);
    } finally {
      setIsSaving(false);
    }
  }

  async function changeOpacity(opacity: number) {
    if (isSaving) return;
    setIsSaving(true);
    const previousOpacity = savedOpacityRef.current;
    opacityPreviewSequenceRef.current += 1;
    try {
      await setAllWindowsOpacity(opacity);
      await saveUiPreference("windowOpacity", opacity.toString());
      savedOpacityRef.current = opacity;
      setPreferences((current) => ({ ...current, opacity }));
      setError("");
    } catch (saveError) {
      try {
        await setAllWindowsOpacity(previousOpacity);
        setPreferences((current) => ({ ...current, opacity: previousOpacity }));
      } catch (restoreError) {
        setError(
          `No se pudo guardar la transparencia y tampoco restaurarla: ${describeError(restoreError)}`,
        );
        setIsSaving(false);
        return;
      }
      setError(`No se pudo guardar la transparencia: ${describeError(saveError)}`);
    } finally {
      setIsSaving(false);
    }
  }

  async function previewOpacity(opacity: number) {
    const sequence = ++opacityPreviewSequenceRef.current;
    setPreferences((current) => ({ ...current, opacity }));

    try {
      await setAllWindowsOpacity(opacity);
      if (sequence === opacityPreviewSequenceRef.current) setError("");
    } catch (previewError) {
      if (sequence !== opacityPreviewSequenceRef.current) return;
      setPreferences((current) => ({
        ...current,
        opacity: savedOpacityRef.current,
      }));
      setError(`No se pudo previsualizar la opacidad: ${describeError(previewError)}`);
    }
  }

  function dismissError() {
    setError("");
  }

  function reportError(message: string) {
    setError(message);
  }

  return {
    preferences,
    platform,
    isLoading,
    isSaving,
    error,
    changeView,
    changeOpacity,
    previewOpacity,
    dismissError,
    reportError,
  };
}
