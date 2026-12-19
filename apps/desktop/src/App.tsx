import { useState } from "react";
import "./App.css";
import AppMainPanel from "./features/app/components/AppMainPanel";
import AppSidebar from "./features/app/components/AppSidebar";
import { useSystemSettings } from "./features/app/hooks/useSystemSettings";
import type { Section } from "./features/app/sections/sectionCatalog";

type AppProps = {
  opacity: number;
  opacityDisabled: boolean;
  onOpacityChange: (opacity: number) => void;
  onOpacityPreview: (opacity: number) => void;
};

function App({
  opacity,
  opacityDisabled,
  onOpacityChange,
  onOpacityPreview,
}: AppProps) {
  const [activeSection, setActiveSection] = useState<Section>("chat");
  const { settings, settingsLoaded, toggleSetting } = useSystemSettings();

  return (
    <main className="app-shell">
      <AppSidebar
        activeSection={activeSection}
        onSectionChange={setActiveSection}
      />
      <AppMainPanel
        activeSection={activeSection}
        settings={settings}
        settingsLoaded={settingsLoaded}
        onSettingToggle={(key) => void toggleSetting(key)}
        opacity={opacity}
        opacityDisabled={opacityDisabled}
        onOpacityChange={onOpacityChange}
        onOpacityPreview={onOpacityPreview}
      />
    </main>
  );
}

export default App;
