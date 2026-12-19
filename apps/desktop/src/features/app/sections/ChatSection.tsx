export default function ChatSection() {
  return (
    <div className="welcome-screen">
      <div className="assistant-orb">✳</div>
      <span className="eyebrow">PERSONAL AI · READY</span>
      <h1>¿En qué puedo ayudarte?</h1>
      <p>
        Tu asistente personal está preparado.
        La inteligencia comienza aquí.
      </p>
      <div className="chat-placeholder">
        <input placeholder="Escribe un mensaje..." />
        <button title="Enviar mensaje">↑</button>
      </div>
      <span className="coming-soon">
        Motor de conversación en preparación
      </span>
    </div>
  );
}
