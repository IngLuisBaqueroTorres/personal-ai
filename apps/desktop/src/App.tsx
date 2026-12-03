
import { useEffect, useState } from "react";
import "./App.css";
import { invoke } from "@tauri-apps/api/core";
import {
  enable,
  disable,
  isEnabled,
} from "@tauri-apps/plugin-autostart";

type Section =
  | "chat"
  | "memory"
  | "voice"
  | "tools"
  | "general"
  | "appearance"
  | "privacy"
  | "models"
  | "connections";

const menuItems = [
  { id: "chat", label: "Conversaciones", icon: "◫" },
  { id: "memory", label: "Memoria", icon: "◈" },
  { id: "voice", label: "Voz", icon: "◖" },
  { id: "tools", label: "Herramientas", icon: "⌘" },
];

const settingsItems = [
  { id: "general", label: "General", icon: "⚙" },
  { id: "appearance", label: "Apariencia", icon: "◐" },
  { id: "privacy", label: "Privacidad y pantalla", icon: "◉" },
  { id: "models", label: "Modelos de IA", icon: "◈" },
  { id: "connections", label: "Conexiones", icon: "⌁" },
];

function App() {
  const [activeSection, setActiveSection] = useState<Section>("chat");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [settings, setSettings] = useState({
    alwaysOnTop: true,
    excludeFromCapture: false,
    startWithWindows: false,
  });
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    async function loadSettings() {
      try {
        const savedSettings = await invoke<{
          alwaysOnTop: boolean;
          excludeFromCapture: boolean;
          startWithWindows: boolean;
        }>("get_settings");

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

        await invoke("set_always_on_top", {
          enabled: savedSettings.alwaysOnTop,
        });

        await invoke("set_exclude_from_capture", {
          enabled: savedSettings.excludeFromCapture,
        });
      } catch (error) {
        console.error("Error cargando configuración:", error);
      } finally {
        setSettingsLoaded(true);
      }
    }

    loadSettings();
  }, []);

  async function toggleSetting(key: keyof typeof settings) {
    const nextValue = !settings[key];

    try {
      if (key === "alwaysOnTop") {
        await invoke("set_always_on_top", {
          enabled: nextValue,
        });
      }

      if (key === "excludeFromCapture") {
        await invoke("set_exclude_from_capture", {
          enabled: nextValue,
        });
      }
      if (key === "startWithWindows") {
        if (nextValue) {
          await enable();
        } else {
          await disable();
        }
      }

      await invoke("save_setting", {
        key,
        value: nextValue,
      });

      setSettings((current) => ({
        ...current,
        [key]: nextValue,
      }));
    } catch (error) {
      console.error(`Error al cambiar ${key}:`, error);
    }
  }

  const currentItem = [...menuItems, ...settingsItems].find(
    (item) => item.id === activeSection
  );

  return (
    <main className="app-shell">
      <aside className={`sidebar ${sidebarCollapsed ? "collapsed" : ""}`}>
        <div className="brand">
          <div className="brand-symbol">✳</div>
          {!sidebarCollapsed && (
            <div className="brand-name">
              <strong>PERSONAL AI</strong>
              <span>YOUR PERSONAL ASSISTANT</span>
            </div>
          )}
        </div>

        <button
          className="collapse-button"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          title="Contraer menú"
        >
          {sidebarCollapsed ? "»" : "«"}
        </button>

        <div className="menu-group">
          {!sidebarCollapsed && <span className="menu-heading">ASISTENTE</span>}

          {menuItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${activeSection === item.id ? "active" : ""}`}
              onClick={() => setActiveSection(item.id as Section)}
              title={sidebarCollapsed ? item.label : undefined}
            >
              <span className="nav-icon">{item.icon}</span>
              {!sidebarCollapsed && <span>{item.label}</span>}
            </button>
          ))}
        </div>

        <div className="menu-group settings-group">
          {!sidebarCollapsed && <span className="menu-heading">SISTEMA</span>}

          {settingsItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${activeSection === item.id ? "active" : ""}`}
              onClick={() => setActiveSection(item.id as Section)}
              title={sidebarCollapsed ? item.label : undefined}
            >
              <span className="nav-icon">{item.icon}</span>
              {!sidebarCollapsed && <span>{item.label}</span>}
            </button>
          ))}
        </div>

        <div className="sidebar-footer">
          <div className="status-indicator" />
          {!sidebarCollapsed && (
            <div>
              <strong>Core activo</strong>
              <span>Versión 0.1.0</span>
            </div>
          )}
        </div>
      </aside>

      <section className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Personal AI</span>
            <span className="breadcrumb-separator">/</span>
            <strong>{currentItem?.label ?? "Inicio"}</strong>
          </div>

          <div className="topbar-status">
            <span className="online-dot" />
            Sistema operativo
          </div>
        </header>

        <div className="content">
          {activeSection === "chat" && (
            <div className="welcome-screen">
              <div className="assistant-orb">✳</div>
              <span className="eyebrow">PERSONAL AI · READY</span>
              <h1>¿En qué puedo ayudarte?</h1>
              <p>
                Tu asistente personal está preparado.
                La inteligencia comienza aquí.
              </p>
              <div className="chat-placeholder">
                <input placeholder="Escribe un mensaje..." />
                <button title="Enviar mensaje">↑</button>
              </div>
              <span className="coming-soon">
                Motor de conversación en preparación
              </span>
            </div>
          )}

          {activeSection === "privacy" && (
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
                  onToggle={() => toggleSetting("alwaysOnTop")}
                  disabled={!settingsLoaded}
                />

                <SettingRow
                  title="Excluir de capturas"
                  description="Solicitar a Windows que excluya la ventana de capturas compatibles."
                  enabled={settings.excludeFromCapture}
                  onToggle={() => toggleSetting("excludeFromCapture")}
                  disabled={!settingsLoaded}
                />

                <div className="notice">
                  <span>ⓘ</span>
                  Esta protección depende del sistema operativo y de la
                  aplicación de captura. No garantiza exclusión universal.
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
                  onToggle={() => toggleSetting("startWithWindows")}
                  disabled={!settingsLoaded}
                />
              </div>
            </div>
          )}

          {activeSection !== "chat" && activeSection !== "privacy" && (
            <div className="placeholder-page">
              <div className="assistant-orb small">✳</div>
              <span className="eyebrow">PERSONAL AI</span>
              <h1>{currentItem?.label}</h1>
              <p>Este módulo formará parte de las próximas etapas del proyecto.</p>
            </div>
          )}
        </div>

        <footer className="main-footer">
          <span>PERSONAL AI</span>
          <span>LOCAL FIRST · PRIVACY BY DESIGN</span>
        </footer>
      </section>
    </main>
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

export default App;
