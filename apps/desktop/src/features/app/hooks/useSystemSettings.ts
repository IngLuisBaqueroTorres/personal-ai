import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  enable,
  disable,
  isEnabled,
} from "@tauri-apps/plugin-autostart";

export type SystemSettings = {
  alwaysOnTop: boolean;
  excludeFromCapture: boolean;
  startWithWindows: boolean;
};

const defaultSettings: SystemSettings = {
  alwaysOnTop: true,
  excludeFromCapture: false,
  startWithWindows: false,
};

export function useSystemSettings() {
  const [settings, setSettings] = useState(defaultSettings);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    async function loadSettings() {
      try {
        const savedSettings = await invoke<SystemSettings>("get_settings");
        const autostartEnabled = await isEnabled();
        const synchronizedSettings = {
          ...savedSettings,
          startWithWindows: autostartEnabled,
        };

        if (savedSettings.startWithWindows !== autostartEnabled) {
          await invoke("save_setting", {
            key: "startWithWindows",
            value: autostartEnabled,
          });
        }

        setSettings(synchronizedSettings);
        await invoke("set_always_on_top", { enabled: savedSettings.alwaysOnTop });
        await invoke("set_exclude_from_capture", {
          enabled: savedSettings.excludeFromCapture,
        });
      } catch (error) {
        console.error("Error cargando configuración:", error);
      } finally {
        setSettingsLoaded(true);
      }
    }

    void loadSettings();
  }, []);

  async function toggleSetting(key: keyof SystemSettings) {
    const nextValue = !settings[key];

    try {
      if (key === "alwaysOnTop") {
        await invoke("set_always_on_top", { enabled: nextValue });
      }

      if (key === "excludeFromCapture") {
        await invoke("set_exclude_from_capture", { enabled: nextValue });
      }

      if (key === "startWithWindows") {
        if (nextValue) {
          await enable();
        } else {
          await disable();
        }
      }

      await invoke("save_setting", { key, value: nextValue });
      setSettings((current) => ({ ...current, [key]: nextValue }));
    } catch (error) {
      console.error(`Error al cambiar ${key}:`, error);
    }
  }

  return { settings, settingsLoaded, toggleSetting };
}
