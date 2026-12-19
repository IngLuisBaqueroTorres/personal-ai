import type { ReactNode } from "react";
import type { SystemSettings } from "../hooks/useSystemSettings";
import AppearanceSection from "../sections/AppearanceSection";
import ChatSection from "../sections/ChatSection";
import ConnectionsSection from "../sections/ConnectionsSection";
import GeneralSection from "../sections/GeneralSection";
import MemorySection from "../sections/MemorySection";
import ModelsSection from "../sections/ModelsSection";
import PrivacySettingsSection from "../sections/PrivacySettingsSection";
import ToolsSection from "../sections/ToolsSection";
import VoiceSection from "../sections/VoiceSection";
import { sectionLabels, type Section } from "../sections/sectionCatalog";

type AppMainPanelProps = {
  activeSection: Section;
  settings: SystemSettings;
  settingsLoaded: boolean;
  onSettingToggle: (key: keyof SystemSettings) => void;
  opacity: number;
  opacityDisabled: boolean;
  onOpacityChange: (opacity: number) => void;
  onOpacityPreview: (opacity: number) => void;
};

const placeholderSections: Record<Exclude<Section, "chat" | "privacy">, ReactNode> = {
  memory: <MemorySection />,
  voice: <VoiceSection />,
  tools: <ToolsSection />,
  general: <GeneralSection />,
  appearance: <AppearanceSection />,
  models: <ModelsSection />,
  connections: <ConnectionsSection />,
};

export default function AppMainPanel({
  activeSection,
  settings,
  settingsLoaded,
  onSettingToggle,
  opacity,
  opacityDisabled,
  onOpacityChange,
  onOpacityPreview,
}: AppMainPanelProps) {
  return (
    <section className="main-panel">
      <header className="topbar">
        <div className="breadcrumb">
          <span>Personal AI</span>
          <span className="breadcrumb-separator">/</span>
          <strong>{sectionLabels[activeSection]}</strong>
        </div>
        <div className="topbar-status">
          <span className="online-dot" />
          Sistema operativo
        </div>
      </header>

      <div className="content">
        {activeSection === "chat" && <ChatSection />}
        {activeSection === "privacy" && (
          <PrivacySettingsSection
            settings={settings}
            settingsLoaded={settingsLoaded}
            onToggle={onSettingToggle}
            opacity={opacity}
            opacityDisabled={opacityDisabled}
            onOpacityChange={onOpacityChange}
            onOpacityPreview={onOpacityPreview}
          />
        )}
        {activeSection !== "chat" && activeSection !== "privacy" && (
          placeholderSections[activeSection]
        )}
      </div>

      <footer className="main-footer">
        <span>PERSONAL AI</span>
        <span>LOCAL FIRST · PRIVACY BY DESIGN</span>
      </footer>
    </section>
  );
}
