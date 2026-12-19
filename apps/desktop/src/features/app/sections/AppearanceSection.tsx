
import { useState } from "react";
import ChatAppearance from "./appearance/ChatAppearance";
import MolecularAppearance from "./../../workspace/components/MolecularAppearance";
import { useMolecularPreferences } from "./../../workspace/hooks/useMolecularPreferences";
import "./AppearanceSection.css";

type AppearanceTab = "chat" | "molecular";

export default function AppearanceSection() {
  const [activeTab, setActiveTab] = useState<AppearanceTab>("chat");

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

  return (
    <section className="appearance-section">
      <header className="appearance-section-header">
        <div>
          <span className="appearance-eyebrow">PERSONAL AI · PERSONALIZACIÓN</span>
          <h1>Apariencia</h1>
          <p>Personaliza la experiencia visual de tu asistente.</p>
        </div>
      </header>

      <nav className="appearance-tabs" aria-label="Configuración de apariencia">
        <button
          type="button"
          className={activeTab === "chat" ? "active" : ""}
          aria-pressed={activeTab === "chat"}
          onClick={() => setActiveTab("chat")}
        >
          Conversaciones
        </button>

        <button
          type="button"
          className={activeTab === "molecular" ? "active" : ""}
          aria-pressed={activeTab === "molecular"}
          onClick={() => setActiveTab("molecular")}
        >
          Vista neuronal
        </button>
      </nav>

      <div className="appearance-tab-content">
        {activeTab === "chat" && <ChatAppearance />}

        {activeTab === "molecular" && (
          <>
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
          </>
        )}
      </div>
    </section>
  );
}
