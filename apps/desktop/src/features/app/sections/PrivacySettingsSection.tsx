import { useEffect, useRef, useState } from "react";
import type { SystemSettings } from "../hooks/useSystemSettings";
import "./PrivacySettingsSection.css";

type PrivacySettingsSectionProps = {
  settings: SystemSettings;
  settingsLoaded: boolean;
  onToggle: (key: keyof SystemSettings) => void;
  opacity: number;
  opacityDisabled: boolean;
  onOpacityChange: (opacity: number) => void;
  onOpacityPreview: (opacity: number) => void;
};

export default function PrivacySettingsSection({
  settings,
  settingsLoaded,
  onToggle,
  opacity,
  opacityDisabled,
  onOpacityChange,
  onOpacityPreview,
}: PrivacySettingsSectionProps) {
  const [opacityDraft, setOpacityDraft] = useState(Math.round(opacity * 100));
  const opacityChangedRef = useRef(false);

  useEffect(() => {
    setOpacityDraft(Math.round(opacity * 100));
  }, [opacity]);

  function commitOpacity() {
    if (!opacityChangedRef.current) return;
    opacityChangedRef.current = false;
    onOpacityChange(opacityDraft / 100);
  }

  return (
    <div className="settings-page">
      <span className="eyebrow">CONFIGURACIÓN</span>
      <h1>Privacidad y pantalla</h1>
      <p className="page-description">
        Controla cómo se comporta Personal AI en tu escritorio.
      </p>

      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-icon">▣</span>
          <div>
            <h3>Comportamiento de ventana</h3>
            <p>Personaliza la visualización del asistente.</p>
          </div>
        </div>
        <SettingRow
          title="Siempre visible"
          description="Mantener Personal AI encima de otras ventanas."
          enabled={settings.alwaysOnTop}
          onToggle={() => onToggle("alwaysOnTop")}
          disabled={!settingsLoaded}
        />
        <SettingRow
          title="Excluir de capturas"
          description="Solicitar a Windows que excluya la ventana de capturas compatibles."
          enabled={settings.excludeFromCapture}
          onToggle={() => onToggle("excludeFromCapture")}
          disabled={!settingsLoaded}
        />
        <div className="window-opacity-setting">
          <label htmlFor="privacy-window-opacity">
            Opacidad de todas las ventanas <strong>{opacityDraft}%</strong>
          </label>
          <p>Aplica el mismo nivel a las ventanas de Personal AI.</p>
          <input
            id="privacy-window-opacity"
            type="range"
            min="35"
            max="100"
            step="1"
            value={opacityDraft}
            disabled={opacityDisabled}
            aria-valuetext={`${opacityDraft}% de opacidad`}
            onChange={(event) => {
              const nextOpacity = Number(event.currentTarget.value);
              opacityChangedRef.current = true;
              setOpacityDraft(nextOpacity);
              onOpacityPreview(nextOpacity / 100);
            }}
            onPointerUp={commitOpacity}
            onKeyUp={commitOpacity}
            onBlur={commitOpacity}
          />
          <div className="window-opacity-labels">
            <span>35 %</span>
            <span>100 %</span>
          </div>
        </div>
        <div className="notice">
          <span>ⓘ</span>
          Esta protección depende del sistema operativo y de la aplicación de
          captura. No garantiza exclusión universal.
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-icon">⌁</span>
          <div>
            <h3>Inicio del sistema</h3>
            <p>Controla cómo se inicia Personal AI.</p>
          </div>
        </div>
        <SettingRow
          title="Iniciar con Windows"
          description="Abrir Personal AI automáticamente al iniciar sesión."
          enabled={settings.startWithWindows}
          onToggle={() => onToggle("startWithWindows")}
          disabled={!settingsLoaded}
        />
      </div>
    </div>
  );
}

type SettingRowProps = {
  title: string;
  description: string;
  enabled: boolean;
  onToggle: () => void;
  disabled?: boolean;
};

function SettingRow({
  title,
  description,
  enabled,
  onToggle,
  disabled,
}: SettingRowProps) {
  return (
    <div className="setting-row">
      <div>
        <h4>{title}</h4>
        <p>{description}</p>
      </div>
      <button
        disabled={disabled}
        className={`toggle ${enabled ? "enabled" : ""}`}
        onClick={onToggle}
        role="switch"
        aria-checked={enabled}
        aria-label={title}
      >
        <span />
      </button>
    </div>
  );
}
