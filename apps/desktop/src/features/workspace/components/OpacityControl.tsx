import { useEffect, useState } from "react";

type OpacityControlProps = {
  opacity: number;
  onChange: (opacity: number) => void;
  disabled?: boolean;
};

export default function OpacityControl({
  opacity,
  onChange,
  disabled = false,
}: OpacityControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState(Math.round(opacity * 100));

  useEffect(() => {
    setDraft(Math.round(opacity * 100));
  }, [opacity]);

  function commit() {
    if (draft !== Math.round(opacity * 100)) {
      onChange(draft / 100);
    }
  }

  return (
    <div className="opacity-control">
      <button
        type="button"
        className={`toolbar-button opacity-trigger ${isOpen ? "selected" : ""}`}
        aria-expanded={isOpen}
        aria-label="Ajustar transparencia"
        title="Ajustar transparencia"
        disabled={disabled}
        onClick={() => setIsOpen((open) => !open)}
      >
        ◐
      </button>
      {isOpen && (
        <div className="opacity-popover">
          <label htmlFor="window-opacity">
            Transparencia <strong>{draft}%</strong>
          </label>
          <input
            id="window-opacity"
            type="range"
            min="35"
            max="100"
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(Number(event.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
          />
          <div className="opacity-range-labels">
            <span>35 %</span>
            <span>100 %</span>
          </div>
        </div>
      )}
    </div>
  );
}
