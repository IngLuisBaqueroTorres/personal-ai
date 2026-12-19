import { invoke } from "@tauri-apps/api/core";

type WindowControlsProps = {
  onError: (message: string) => void;
};

const windowActions = [
  { command: "minimize_window", label: "Minimizar", icon: "−" },
  { command: "toggle_maximize_window", label: "Maximizar o restaurar", icon: "□" },
  { command: "close_window", label: "Cerrar", icon: "×" },
] as const;

export default function WindowControls({ onError }: WindowControlsProps) {
  async function runAction(command: (typeof windowActions)[number]["command"]) {
    try {
      await invoke(command);
    } catch (error) {
      onError(`No se pudo controlar la ventana: ${String(error)}`);
    }
  }

  return (
    <div className="window-controls" aria-label="Controles de ventana">
      {windowActions.map((action) => (
        <button
          key={action.command}
          type="button"
          className={`window-control ${action.command === "close_window" ? "close" : ""}`}
          aria-label={action.label}
          title={action.label}
          onClick={() => void runAction(action.command)}
        >
          {action.icon}
        </button>
      ))}
    </div>
  );
}
