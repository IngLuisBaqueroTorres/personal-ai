export type Section =
  | "chat"
  | "memory"
  | "voice"
  | "tools"
  | "general"
  | "appearance"
  | "privacy"
  | "models"
  | "connections";

export type SectionItem = {
  id: Section;
  label: string;
  icon: string;
};

export const assistantSections: SectionItem[] = [
  { id: "chat", label: "Conversaciones", icon: "◫" },
  { id: "memory", label: "Memoria", icon: "◈" },
  { id: "voice", label: "Voz", icon: "◖" },
  { id: "tools", label: "Herramientas", icon: "⌘" },
];

export const systemSections: SectionItem[] = [
  { id: "general", label: "General", icon: "⚙" },
  { id: "appearance", label: "Apariencia", icon: "◐" },
  { id: "privacy", label: "Privacidad y pantalla", icon: "◉" },
  { id: "models", label: "Modelos de IA", icon: "◈" },
  { id: "connections", label: "Conexiones", icon: "⌁" },
];

export const sectionLabels: Record<Section, string> = {
  chat: "Conversaciones",
  memory: "Memoria",
  voice: "Voz",
  tools: "Herramientas",
  general: "General",
  appearance: "Apariencia",
  privacy: "Privacidad y pantalla",
  models: "Modelos de IA",
  connections: "Conexiones",
};
