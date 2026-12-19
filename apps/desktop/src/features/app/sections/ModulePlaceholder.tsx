type ModulePlaceholderProps = {
  title: string;
  icon: string;
};

export default function ModulePlaceholder({ title, icon }: ModulePlaceholderProps) {
  return (
    <div className="placeholder-page">
      <div className="assistant-orb small">{icon}</div>
      <span className="eyebrow">PERSONAL AI</span>
      <h1>{title}</h1>
      <p>Este módulo formará parte de las próximas etapas del proyecto.</p>
    </div>
  );
}
