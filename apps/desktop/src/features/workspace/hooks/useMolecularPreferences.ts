
import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  defaultMolecularColor,
  isValidMolecularColor,
} from "../molecularPalettes";
import {
  defaultElectronDensity,
} from "../molecularParticles";
import { defaultMolecularViewSize } from "../molecularViewSize";
import {
  loadUiPreferences,
  saveUiPreference,
  setMolecularWindowSize,
} from "../services/preferences";

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function useMolecularPreferences() {
  const [color, setColor] = useState(defaultMolecularColor);
  const [electronDensity, setElectronDensity] = useState(defaultElectronDensity);
  const [molecularViewSize, setMolecularViewSize] = useState(defaultMolecularViewSize);
  const [isMolecularActive, setIsMolecularActive] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDensitySaving, setIsDensitySaving] = useState(false);
  const [isViewSizeSaving, setIsViewSizeSaving] = useState(false);

  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const electronDensityRef = useRef(defaultElectronDensity);
  const savedElectronDensityRef = useRef(defaultElectronDensity);
  const molecularViewSizeRef = useRef(defaultMolecularViewSize);
  const savedMolecularViewSizeRef = useRef(defaultMolecularViewSize);
  const molecularActiveRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    let unlistenView: (() => void) | undefined;

    void listen<string>("workspace-view-updated", ({ payload }) => {
      if (mounted) {
        const active = payload === "molecular";
        molecularActiveRef.current = active;
        setIsMolecularActive(active);
      }
    }).then((unlisten) => {
      if (mounted) {
        unlistenView = unlisten;
      } else {
        unlisten();
      }
    }).catch((listenError: unknown) => {
      if (mounted) {
        setError(`No se pudo sincronizar la vista: ${describeError(listenError)}`);
      }
    });

    async function loadPreferences() {
      try {
        const preferences = await loadUiPreferences();

        if (!mounted) return;

        setColor(preferences.molecularColor);

        setElectronDensity(preferences.molecularElectronDensity);
        electronDensityRef.current = preferences.molecularElectronDensity;
        savedElectronDensityRef.current = preferences.molecularElectronDensity;

        setMolecularViewSize(preferences.molecularViewSize);
        molecularViewSizeRef.current = preferences.molecularViewSize;
        savedMolecularViewSizeRef.current = preferences.molecularViewSize;

        molecularActiveRef.current = preferences.activeView === "molecular";
        setIsMolecularActive(molecularActiveRef.current);
      } catch (loadError) {
        if (mounted) {
          setError(`No se pudieron cargar las preferencias moleculares: ${describeError(loadError)}`);
        }
      } finally {
        if (mounted) setIsLoading(false);
      }
    }

    void loadPreferences();

    return () => {
      mounted = false;
      unlistenView?.();
    };
  }, []);

  async function applyColor(nextColor: string) {
    if (isSaving || !isValidMolecularColor(nextColor)) return;

    setIsSaving(true);
    setError("");
    setSaved(false);

    try {
      await saveUiPreference("molecularColor", nextColor);
      await emit("molecular-color-updated", nextColor);
      setColor(nextColor);
      setSaved(true);
    } catch (saveError) {
      setError(`No se pudo guardar el color: ${describeError(saveError)}`);
    } finally {
      setIsSaving(false);
    }
  }

  function previewElectronDensity(nextDensity: number) {
    electronDensityRef.current = nextDensity;
    setElectronDensity(nextDensity);
    setSaved(false);
    setError("");

    void emit("molecular-electron-density-preview", nextDensity).catch(
      (previewError: unknown) => {
        setError(`No se pudo previsualizar la densidad: ${describeError(previewError)}`);
      },
    );
  }

  async function saveElectronDensity() {
    const density = electronDensityRef.current;

    if (isDensitySaving || density === savedElectronDensityRef.current) return;

    setIsDensitySaving(true);
    setError("");

    try {
      await saveUiPreference("molecularElectronDensity", density.toString());
      await emit("molecular-electron-density-updated", density);
      savedElectronDensityRef.current = density;
      setSaved(true);
    } catch (saveError) {
      setError(`No se pudo guardar la cantidad de electrones: ${describeError(saveError)}`);
    } finally {
      setIsDensitySaving(false);
    }
  }

  function previewMolecularViewSize(nextSize: number) {
    molecularViewSizeRef.current = nextSize;
    setMolecularViewSize(nextSize);
    setSaved(false);
    setError("");

    const preview = molecularActiveRef.current
      ? setMolecularWindowSize(nextSize)
      : Promise.resolve();

    void preview
      .then(() => emit("molecular-view-size-preview", nextSize))
      .catch((sizeError: unknown) => {
        setError(`No se pudo previsualizar el tamaño molecular: ${describeError(sizeError)}`);
      });
  }

  async function saveMolecularViewSize() {
    const size = molecularViewSizeRef.current;

    if (isViewSizeSaving || size === savedMolecularViewSizeRef.current) return;

    setIsViewSizeSaving(true);
    setError("");

    try {
      if (molecularActiveRef.current) {
        await setMolecularWindowSize(size);
      }

      await saveUiPreference("molecularViewSize", size.toString());
      await emit("molecular-view-size-updated", size);

      savedMolecularViewSizeRef.current = size;
      setSaved(true);
    } catch (saveError) {
      setError(`No se pudo guardar el tamaño molecular: ${describeError(saveError)}`);
    } finally {
      setIsViewSizeSaving(false);
    }
  }

  return {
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
  };
}
