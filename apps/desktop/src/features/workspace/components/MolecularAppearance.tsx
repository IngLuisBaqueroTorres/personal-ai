
import type { CSSProperties } from "react";
import {
  molecularPalettes,
  isValidMolecularColor,
} from "../molecularPalettes";
import { getElectronCount } from "../molecularParticles";

type MolecularAppearanceProps = {
  color: string;
  electronDensity: number;
  molecularViewSize: number;
  isMolecularActive: boolean;
  isLoading: boolean;
  isSaving: boolean;
  isDensitySaving: boolean;
  isViewSizeSaving: boolean;
  onApplyColor: (color: string) => void;
  onPreviewElectronDensity: (density: number) => void;
  onSaveElectronDensity: () => void;
  onPreviewMolecularViewSize: (size: number) => void;
  onSaveMolecularViewSize: () => void;
};

export default function MolecularAppearance({
  color,
  electronDensity,
  molecularViewSize,
  isMolecularActive,
  isLoading,
  isSaving,
  isDensitySaving,
  isViewSizeSaving,
  onApplyColor,
  onPreviewElectronDensity,
  onSaveElectronDensity,
  onPreviewMolecularViewSize,
  onSaveMolecularViewSize,
}: MolecularAppearanceProps) {
  return (
    <>
      <header className="molecular-settings-header">
        <span className="settings-window-eyebrow">PERSONAL AI · APARIENCIA</span>
        <h1>Vista molecular</h1>
        <p>Elige un acabado metálico o define un color personalizado.</p>
      </header>

      <section className="molecular-palette-section" aria-labelledby="palette-title">
        <div className="palette-section-heading">
          <h2 id="palette-title">Acabados metálicos</h2>
          <span>7 tonos</span>
        </div>

        <div className="molecular-palette-grid">
          {molecularPalettes.map((palette) => (
            <button
              key={palette.color}
              type="button"
              className={`molecular-palette-option ${color === palette.color ? "selected" : ""}`}
              style={{ "--swatch-color": palette.color } as CSSProperties}
              aria-pressed={color === palette.color}
              disabled={isLoading || isSaving}
              onClick={() => onApplyColor(palette.color)}
            >
              <span className="palette-swatch" />
              <span>{palette.label}</span>
              {color === palette.color && (
                <span className="palette-check" aria-hidden="true">✓</span>
              )}
            </button>
          ))}
        </div>
      </section>

      <section className="electron-density-card" aria-labelledby="electron-density-title">
        <div className="density-heading">
          <div>
            <h2 id="electron-density-title">Densidad de partículas</h2>
            <p>Ajusta la cantidad adicional sobre la densidad actual.</p>
          </div>
          <strong>+{electronDensity}%</strong>
        </div>

        <input
          className="electron-density-range"
          type="range"
          min="0"
          max="100"
          step="1"
          value={electronDensity}
          aria-label="Densidad adicional de partículas"
          aria-valuetext={`${electronDensity}% adicional, ${getElectronCount(electronDensity)} partículas`}
          disabled={isLoading || isDensitySaving}
          onChange={(event) =>
            onPreviewElectronDensity(Number(event.currentTarget.value))
          }
          onPointerUp={onSaveElectronDensity}
          onKeyUp={onSaveElectronDensity}
          onBlur={onSaveElectronDensity}
        />

        <div className="density-range-labels">
          <span>Base</span>
          <span>{getElectronCount(electronDensity)} partículas</span>
          <span>+100 %</span>
        </div>
      </section>

      <section className="electron-density-card" aria-labelledby="molecular-view-size-title">
        <div className="density-heading">
          <div>
            <h2 id="molecular-view-size-title">Tamaño en pantalla</h2>
            <p>
              La molécula se centra y ocupa este porcentaje del lado más corto del monitor.
              {isMolecularActive
                ? " El cambio se previsualiza al instante."
                : " Se aplicará al abrir la vista molecular."}
            </p>
          </div>
          <strong>{molecularViewSize}%</strong>
        </div>

        <input
          className="electron-density-range"
          type="range"
          min="0"
          max="100"
          step="1"
          value={molecularViewSize}
          aria-label="Porcentaje de pantalla ocupado por la molécula"
          aria-valuetext={`${molecularViewSize}% de la pantalla; 0% usa el tamaño mínimo visible`}
          disabled={isLoading || isViewSizeSaving}
          onChange={(event) =>
            onPreviewMolecularViewSize(Number(event.currentTarget.value))
          }
          onPointerUp={onSaveMolecularViewSize}
          onKeyUp={onSaveMolecularViewSize}
          onBlur={onSaveMolecularViewSize}
        />

        <div className="density-range-labels">
          <span>Mínimo visible</span>
          <span>100 %</span>
        </div>
      </section>

      <section className="custom-color-card" aria-labelledby="custom-color-title">
        <div>
          <h2 id="custom-color-title">Color personalizado</h2>
          <p>El acabado metalizado se adapta al tono seleccionado.</p>
        </div>

        <label className="custom-color-picker">
          <span className="sr-only">Seleccionar color personalizado</span>
          <input
            type="color"
            value={color}
            disabled={isLoading || isSaving}
            onChange={(event) => {
              const nextColor = event.currentTarget.value;
              if (isValidMolecularColor(nextColor)) {
                onApplyColor(nextColor);
              }
            }}
          />
          <span aria-hidden="true">Elegir</span>
        </label>
      </section>
    </>
  );
}
