export type MolecularPalette = {
  label: string;
  color: string;
};

export const molecularPalettes: MolecularPalette[] = [
  { label: "Cian holográfico", color: "#36c8e8" },
  { label: "Oro metálico", color: "#c9952e" },
  { label: "Morado titanio", color: "#9b74e8" },
  { label: "Rojo rubí", color: "#e45454" },
  { label: "Azul cobalto", color: "#438eff" },
  { label: "Verde esmeralda", color: "#41c994" },
  { label: "Plata líquida", color: "#a9c2d0" },
  { label: "Naranja metálico", color: "#ff5e00" },
];

export const defaultMolecularColor = molecularPalettes[0].color;

export function isValidMolecularColor(color: string) {
  return /^#[\da-fA-F]{6}$/.test(color);
}
