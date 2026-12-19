import { invoke } from "@tauri-apps/api/core";

export type WorkspaceView = "main" | "molecular" | "chat";

export type UiPreferences = {
  activeView: WorkspaceView;
  opacity: number;
  molecularColor: string;
  molecularElectronDensity: number;
  molecularViewSize: number;
};

export function loadUiPreferences() {
  return invoke<UiPreferences>("get_ui_preferences");
}

export function saveUiPreference(
  key:
    | "activeView"
    | "windowOpacity"
    | "molecularColor"
    | "molecularElectronDensity"
    | "molecularViewSize",
  value: string,
) {
  return invoke("save_ui_preference", { key, value });
}

export function setAllWindowsOpacity(opacity: number) {
  return invoke("set_all_windows_opacity", { opacity });
}

export function setMolecularWindowTransparency() {
  return invoke("set_molecular_window_transparency");
}

export function setWindowShadow(enabled: boolean) {
  return invoke("set_window_shadow", { enabled });
}

export function setWorkspaceWindowSize(view: WorkspaceView, molecularViewSize: number) {
  return invoke("set_workspace_window_size", { view, molecularViewSize });
}

export function setMolecularWindowSize(percentage: number) {
  return invoke("set_molecular_window_size", { percentage });
}

export function getRuntimePlatform() {
  return invoke<string>("get_runtime_platform");
}
