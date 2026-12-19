import React from "react";
import ReactDOM from "react-dom/client";
import Workspace from "./features/workspace/Workspace";
import MolecularSettingsWindow from "./features/workspace/components/MolecularSettingsWindow";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {new URLSearchParams(window.location.search).get("window") === "molecular-settings"
      ? <MolecularSettingsWindow />
      : <Workspace />}
  </React.StrictMode>,
);
