import { useUiPreferences } from "./hooks/useUiPreferences";
import App from "../../App";
import ChatView from "./components/ChatView";
import MolecularView from "./components/MolecularView";
import TitleBar from "./components/TitleBar";
import "./Workspace.css";

export default function Workspace() {
  const {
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
  } = useUiPreferences();

  return (
    <main
      className={`workspace ${preferences.activeView === "molecular" ? "workspace-molecular" : ""}`}
      style={{
        opacity: platform === "windows" ? 1 : preferences.opacity,
      }}
    >
      {!isLoading && preferences.activeView !== "molecular" && (
        <TitleBar
          activeView={preferences.activeView}
          opacity={preferences.opacity}
          disabled={isSaving}
          onViewChange={(view) => void changeView(view)}
          onOpacityChange={(opacity) => void changeOpacity(opacity)}
          onError={reportError}
        />
      )}

      {isLoading ? (
        <section className="workspace-loading" aria-label="Cargando configuración">
          <span className="loading-indicator" />
        </section>
      ) : preferences.activeView === "main" ? (
        <section className="workspace-main-view">
          <App
            opacity={preferences.opacity}
            opacityDisabled={isSaving}
            onOpacityChange={(opacity) => void changeOpacity(opacity)}
            onOpacityPreview={(opacity) => void previewOpacity(opacity)}
          />
        </section>
      ) : preferences.activeView === "molecular" ? (
        <MolecularView
          color={preferences.molecularColor}
          electronDensity={preferences.molecularElectronDensity}
          onBackToMain={() => void changeView("main")}
          onError={reportError}
        />
      ) : (
        <ChatView />
      )}

      {error && (
        <div className="workspace-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={dismissError} aria-label="Cerrar aviso">×</button>
        </div>
      )}
    </main>
  );
}
