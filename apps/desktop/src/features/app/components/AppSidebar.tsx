import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  assistantSections,
  systemSections,
  type Section,
} from "../sections/sectionCatalog";

type AppSidebarProps = {
  activeSection: Section;
  onSectionChange: (section: Section) => void;
};

export default function AppSidebar({
  activeSection,
  onSectionChange,
}: AppSidebarProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [molecularMenuOpen, setMolecularMenuOpen] = useState(false);
  const [molecularWindowError, setMolecularWindowError] = useState("");

  async function openMolecularSettings() {
    try {
      await invoke("open_molecular_settings_window");
      setMolecularWindowError("");
    } catch (error) {
      setMolecularWindowError(`No se pudo abrir la configuración molecular: ${String(error)}`);
    }
  }

  return (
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
        onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
        title="Contraer menú"
        aria-label={sidebarCollapsed ? "Expandir menú" : "Contraer menú"}
      >
        {sidebarCollapsed ? "»" : "«"}
      </button>

      <div className="menu-group">
        {!sidebarCollapsed && <span className="menu-heading">ASISTENTE</span>}
        {assistantSections.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${activeSection === item.id ? "active" : ""}`}
            onClick={() => onSectionChange(item.id)}
            title={sidebarCollapsed ? item.label : undefined}
          >
            <span className="nav-icon">{item.icon}</span>
            {!sidebarCollapsed && <span>{item.label}</span>}
          </button>
        ))}
      </div>

      <div className="menu-group settings-group">
        {!sidebarCollapsed && <span className="menu-heading">SISTEMA</span>}
        {systemSections.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${activeSection === item.id ? "active" : ""}`}
            onClick={() => onSectionChange(item.id)}
            title={sidebarCollapsed ? item.label : undefined}
          >
            <span className="nav-icon">{item.icon}</span>
            {!sidebarCollapsed && <span>{item.label}</span>}
          </button>
        ))}

        <button
          className={`nav-item molecular-menu-toggle ${molecularMenuOpen ? "active" : ""}`}
          onClick={() => setMolecularMenuOpen((open) => !open)}
          title={sidebarCollapsed ? "Vista molecular" : undefined}
          aria-expanded={molecularMenuOpen}
        >
          <span className="nav-icon">◌</span>
          {!sidebarCollapsed && <span>Vista molecular</span>}
          {!sidebarCollapsed && (
            <span className="submenu-chevron">{molecularMenuOpen ? "⌄" : "›"}</span>
          )}
        </button>

        {molecularMenuOpen && (
          <div className="nav-submenu">
            <button
              className="nav-item nav-subitem"
              onClick={() => void openMolecularSettings()}
              title={sidebarCollapsed ? "Configurar apariencia" : undefined}
            >
              <span className="nav-icon">◈</span>
              {!sidebarCollapsed && <span>Configurar apariencia</span>}
            </button>
            {molecularWindowError && !sidebarCollapsed && (
              <span className="nav-submenu-error" role="alert">{molecularWindowError}</span>
            )}
          </div>
        )}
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
  );
}
