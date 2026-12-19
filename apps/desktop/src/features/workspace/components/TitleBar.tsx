import { invoke } from "@tauri-apps/api/core";
import type { PointerEvent } from "react";
import type { WorkspaceView } from "../services/preferences";
import OpacityControl from "./OpacityControl";
import WindowControls from "./WindowControls";
import "./TitleBar.css";

type TitleBarProps = {
  activeView: WorkspaceView;
  opacity: number;
  onViewChange: (view: WorkspaceView) => void;
  onOpacityChange: (opacity: number) => void;
  onError: (message: string) => void;
  disabled?: boolean;
};

const views: { id: WorkspaceView; label: string }[] = [
  { id: "main", label: "Principal" },
  { id: "molecular", label: "Molecular" },
  { id: "chat", label: "Chat" },
];

export default function TitleBar({
  activeView,
  opacity,
  onViewChange,
  onOpacityChange,
  onError,
  disabled = false,
}: TitleBarProps) {
  function startDragging(event: PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    void invoke("start_window_dragging").catch((error: unknown) => {
      onError(`No se pudo mover la ventana: ${String(error)}`);
    });
  }

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-brand" data-tauri-drag-region>
        <span
          className="brand-mark"
          title="Mantén y arrastra para mover la ventana"
          aria-label="Mantén y arrastra para mover la ventana"
          onPointerDown={startDragging}
        >
          N
        </span>
        <span className="brand-copy" data-tauri-drag-region>
          <strong>PERSONAL AI</strong>
          <small>LOCAL ASSISTANT</small>
        </span>
      </div>

      <nav className="view-switcher" aria-label="Cambiar vista">
        {views.map((view) => (
          <button
            key={view.id}
            type="button"
            className={activeView === view.id ? "active" : ""}
            disabled={disabled}
            aria-pressed={activeView === view.id}
            onClick={() => onViewChange(view.id)}
          >
            {view.label}
          </button>
        ))}
      </nav>

      <div className="titlebar-actions">
        <OpacityControl
          opacity={opacity}
          onChange={onOpacityChange}
          disabled={disabled}
        />
        <WindowControls onError={onError} />
      </div>
    </header>
  );
}
