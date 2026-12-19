import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ChangeEvent,
  type DragEvent,
  type ClipboardEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  getInterviewSkill,
  saveInterviewSkill,
  getInterviewModeEnabled,
  saveInterviewModeEnabled,
  generateAIResponseStream,
  listenToAIStream,
  getActiveAIProvider,
  saveActiveAIProvider,
  hasProviderCredential,
  getAnthropicModels,
  getAIModel,
  saveAIModel,
  type AIProvider,
  type AIMessage,
  type AIImage,
} from "../../app/services/aiService";
import "./ChatView.css";

import MessageContent from "../../../app/components/chat/components/MessageContent";
type AttachedImage = AIImage & {
  id: string;
  name: string;
  preview: string;
};

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  images?: AttachedImage[];
};

const OPENAI_MODEL = "gpt-4o-mini";
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_IMAGES = 5;
const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

export const DEFAULT_INTERVIEW_SKILL =
  "You are assisting me during a technical job interview.\n\n" +
  "Act as a senior software engineer with strong expertise in software development, architecture, Java, Spring Boot, microservices, databases, cloud technologies, and modern engineering practices.\n\n" +
  "Analyze the interviewer's questions and generate accurate, technically sound answers.\n\n" +
  "Respond directly and naturally, as if I were answering the interviewer myself.\n\n" +
  "Avoid introductions, unnecessary explanations, generic phrases, and comments about what you are doing.\n\n" +
  "Keep answers concise but sufficiently detailed to demonstrate senior-level technical knowledge.\n\n" +
  "Use professional, natural language. Do not invent personal experience, projects, or technical knowledge that has not been established.";

function mergeInterviewDraft(existing: string, incoming: string): string {
  const left = existing.trim();
  const right = incoming.trim();
  if (!right) return existing;
  if (!left) return right;

  const leftWords = left.split(/\s+/);
  const rightWords = right.split(/\s+/);
  const normalized = (word: string) =>
    word
      .toLocaleLowerCase("es")
      .replace(/[^\wáéíóúüñ]+/gi, "");

  const maxOverlap = Math.min(leftWords.length, rightWords.length, 12);
  let overlap = 0;
  for (let size = maxOverlap; size > 0; size -= 1) {
    const leftSuffix = leftWords.slice(-size).map(normalized).join(" ");
    const rightPrefix = rightWords.slice(0, size).map(normalized).join(" ");
    if (leftSuffix && leftSuffix === rightPrefix) {
      overlap = size;
      break;
    }
  }

  const remainder = rightWords.slice(overlap).join(" ").trim();
  return remainder ? `${left} ${remainder}` : left;
}

function isRepeatedHallucination(text: string): boolean {
  const words = text
    .trim()
    .split(/\s+/)
    .map((word) =>
      word
        .toLocaleLowerCase("es")
        .replace(/[^\wáéíóúüñ]+/gi, ""),
    )
    .filter(Boolean);
  if (words.length < 12) return false;

  const counts = new Map<string, number>();
  for (const word of words) {
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  const highest = Math.max(...counts.values());
  return highest / words.length >= 0.35;
}

export default function ChatView() {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attachments, setAttachments] = useState<AttachedImage[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  const [provider, setProvider] = useState<AIProvider>("lmStudio");
  const [openAIConfigured, setOpenAIConfigured] = useState(false);
  const [anthropicConfigured, setAnthropicConfigured] = useState(false);

  const [anthropicModels, setAnthropicModels] = useState<string[]>([]);
  const [anthropicModel, setAnthropicModel] = useState("");

  const [loadingConfig, setLoadingConfig] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);

  const [feedback, setFeedback] = useState("");
  const [isError, setIsError] = useState(false);
  const [interviewPanelOpen, setInterviewPanelOpen] = useState(false);
  const [interviewSkill, setInterviewSkill] = useState(DEFAULT_INTERVIEW_SKILL);
  const [savedInterviewSkill, setSavedInterviewSkill] =
    useState(DEFAULT_INTERVIEW_SKILL);
  const [interviewEnabled, setInterviewEnabled] = useState(false);
  const [interviewListeningStatus, setInterviewListeningStatus] =
    useState<"Disabled" | "Starting" | "Listening" | "Error">("Disabled");
  const [interviewError, setInterviewError] = useState("");
  const interviewContextRef = useRef<Array<{ start: number; text: string }>>([]);
  const interviewEnabledRef = useRef(false);

  useEffect(() => {
    let active = true;

    async function loadConfiguration() {
      try {
        const [savedProvider, hasOpenAI, hasAnthropic] =
          await Promise.all([
            getActiveAIProvider(),
            hasProviderCredential("openAI"),
            hasProviderCredential("anthropic"),
          ]);

        if (!active) return;

        setOpenAIConfigured(hasOpenAI);
        setAnthropicConfigured(hasAnthropic);

        let selectedProvider = savedProvider;

        if (
          (selectedProvider === "openAI" && !hasOpenAI) ||
          (selectedProvider === "anthropic" && !hasAnthropic)
        ) {
          selectedProvider = "lmStudio";
          await saveActiveAIProvider("lmStudio");
        }

        if (!active) return;

        setProvider(selectedProvider);

        if (hasAnthropic) {
          const [models, savedModel] = await Promise.all([
            getAnthropicModels(),
            getAIModel("anthropic"),
          ]);

          if (!active) return;

          setAnthropicModels(models);

          if (models.length > 0) {
            const selectedModel =
              savedModel && models.includes(savedModel)
                ? savedModel
                : models[0];

            setAnthropicModel(selectedModel);

            if (selectedModel !== savedModel) {
              await saveAIModel("anthropic", selectedModel);
            }
          }
        }

        if (hasOpenAI) {
          const savedModel = await getAIModel("openAI");

          if (!active) return;

          if (!savedModel) {
            await saveAIModel("openAI", OPENAI_MODEL);
          }
        }
      } catch (error) {
        if (active) {
          setFeedback(String(error));
          setIsError(true);
        }
      } finally {
        if (active) setLoadingConfig(false);
      }
    }

    loadConfiguration();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlistenRemote: UnlistenFn | undefined;

    async function loadInterviewConfiguration() {
      try {
        const [skill] = await Promise.all([
          getInterviewSkill(),
          getInterviewModeEnabled(),
        ]);
        if (!active) return;
        setInterviewSkill(skill);
        setSavedInterviewSkill(skill);
      } catch (error) {
        if (active) {
          setInterviewError(String(error));
          setInterviewListeningStatus("Error");
        }
      }
    }

    listen<Record<string, unknown>>(
      "remote-audio-transcription",
      (event) => {
        const payload = event.payload;
        if (!interviewEnabledRef.current) return;

        if (payload.type === "status") {
          if (payload.state === "starting") {
            setInterviewListeningStatus("Starting");
          } else if (payload.state === "ready" || payload.state === "listening") {
            setInterviewListeningStatus("Listening");
            setInterviewError("");
          } else if (payload.state === "stopped") {
            setInterviewListeningStatus("Disabled");
          } else if (payload.state === "device_changed") {
            setInterviewListeningStatus("Starting");
          } else if (payload.state === "backpressure") {
            setInterviewListeningStatus("Listening");
            setInterviewError("");
          }
          return;
        }

        if (payload.type === "ready") {
          setInterviewListeningStatus("Listening");
          setInterviewError("");
          return;
        }

        if (payload.type === "error") {
          setInterviewListeningStatus("Error");
          setInterviewError(
            String(payload.error || "No se pudo iniciar el audio remoto."),
          );
          interviewEnabledRef.current = false;
          setInterviewEnabled(false);
          void saveInterviewModeEnabled(false);
          return;
        }

        if (payload.type === "result") {
          const transcription = payload.result as
            | { text?: string }
            | undefined;
          const text = transcription?.text?.trim();
          if (!text) return;
          if (isRepeatedHallucination(text)) return;

          setDraft((current) =>
            mergeInterviewDraft(current, text),
          );

          const start = Number(payload.chunkStart || 0);
          const context = interviewContextRef.current;
          context.push({ start, text });
          const cutoff = start - 25;
          interviewContextRef.current = context.filter(
            (item) => item.start >= cutoff,
          );
        }
      },
    ).then((listener) => {
      unlistenRemote = listener;
    });

    void loadInterviewConfiguration();

    return () => {
      active = false;
      unlistenRemote?.();
      if (interviewEnabledRef.current) {
        void invoke("stop_interview_remote");
      }
    };
  }, []);

  async function saveInterviewConfiguration() {
    try {
      await saveInterviewSkill(interviewSkill);
      setSavedInterviewSkill(interviewSkill);
      setInterviewError("");
      setFeedback("Interview Skill guardado.");
      setIsError(false);
    } catch (error) {
      setInterviewError(String(error));
    }
  }

  async function toggleInterviewMode(enabled: boolean) {
    setInterviewError("");
    interviewEnabledRef.current = enabled;
    setInterviewEnabled(enabled);

    try {
      await saveInterviewModeEnabled(enabled);
      if (enabled) {
        setInterviewListeningStatus("Starting");
        await invoke("start_interview_remote");
      } else {
        await invoke("stop_interview_remote");
        setInterviewListeningStatus("Disabled");
      }
    } catch (error) {
      interviewEnabledRef.current = false;
      setInterviewEnabled(false);
      setInterviewListeningStatus("Error");
      setInterviewError(
        typeof error === "string"
          ? error
          : "No se pudo configurar Interview Mode.",
      );
      await saveInterviewModeEnabled(false);
    }
  }

  async function handleProviderChange(
    event: ChangeEvent<HTMLSelectElement>,
  ) {
    const nextProvider = event.target.value as AIProvider;

    if (nextProvider === "openAI" && !openAIConfigured) {
      setFeedback("Configura primero tu API Key de OpenAI.");
      setIsError(true);
      return;
    }

    if (nextProvider === "anthropic" && !anthropicConfigured) {
      setFeedback("Configura primero tu API Key de Claude.");
      setIsError(true);
      return;
    }

    if (nextProvider === "anthropic" && !anthropicModel) {
      setFeedback("No hay un modelo de Claude disponible.");
      setIsError(true);
      return;
    }

    try {
      await saveActiveAIProvider(nextProvider);
      setProvider(nextProvider);
      setFeedback("Proveedor actualizado correctamente.");
      setIsError(false);
    } catch (error) {
      setFeedback(String(error));
      setIsError(true);
    }
  }

  async function handleAnthropicModelChange(
    event: ChangeEvent<HTMLSelectElement>,
  ) {
    const nextModel = event.target.value;
    setAnthropicModel(nextModel);

    try {
      await saveAIModel("anthropic", nextModel);
      setFeedback("Modelo de Claude guardado correctamente.");
      setIsError(false);
    } catch (error) {
      setFeedback(String(error));
      setIsError(true);
    }
  }

  function addImages(files: FileList | File[]) {
    const selectedFiles = Array.from(files).filter((file) =>
      file.type.startsWith("image/"),
    );

    if (selectedFiles.length === 0) return;

    const remainingSlots = MAX_IMAGES - attachments.length;

    if (remainingSlots <= 0) {
      setFeedback(`Puedes adjuntar un máximo de ${MAX_IMAGES} imágenes.`);
      setIsError(true);
      return;
    }

    const acceptedFiles = selectedFiles.slice(0, remainingSlots);

    if (selectedFiles.length > remainingSlots) {
      setFeedback(`Solo puedes adjuntar ${MAX_IMAGES} imágenes por mensaje.`);
      setIsError(true);
    }

    for (const file of acceptedFiles) {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        setFeedback(`Formato no compatible: ${file.name}`);
        setIsError(true);
        continue;
      }

      if (file.size > MAX_IMAGE_SIZE) {
        setFeedback(`${file.name} supera el límite de 10 MB.`);
        setIsError(true);
        continue;
      }

      const reader = new FileReader();

      reader.onload = () => {
        if (typeof reader.result !== "string") return;

        const base64 = reader.result.split(",")[1];

        if (!base64) return;

        const image: AttachedImage = {
          id: crypto.randomUUID(),
          name: file.name,
          mimeType: file.type,
          data: base64,
          preview: reader.result,
        };

        setAttachments((current) => {
          if (current.length >= MAX_IMAGES) return current;
          return [...current, image];
        });

        setFeedback("");
        setIsError(false);
      };

      reader.onerror = () => {
        setFeedback(`No se pudo leer ${file.name}.`);
        setIsError(true);
      };

      reader.readAsDataURL(file);
    }
  }

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      addImages(event.target.files);
    }

    event.target.value = "";
  }

  function removeAttachment(id: string) {
    setAttachments((current) =>
      current.filter((image) => image.id !== id),
    );
  }

  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();

    dragCounterRef.current += 1;

    if (event.dataTransfer.types.includes("Files")) {
      setIsDragging(true);
    }
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();

    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();

    dragCounterRef.current -= 1;

    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();

    dragCounterRef.current = 0;
    setIsDragging(false);

    if (event.dataTransfer.files.length > 0) {
      addImages(event.dataTransfer.files);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const items = Array.from(event.clipboardData.items);

    const imageFiles = items
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);

    if (imageFiles.length > 0) {
      event.preventDefault();
      addImages(imageFiles);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const text = draft.trim();

    if ((!text && attachments.length === 0) || isGenerating || loadingConfig) {
      return;
    }

    if (provider === "anthropic" && !anthropicModel) {
      setFeedback("Selecciona un modelo de Claude.");
      setIsError(true);
      return;
    }

    const userMessageId = Date.now();

    const sentImages = [...attachments];

    const userMessage: ChatMessage = {
      id: userMessageId,
      role: "user",
      text,
      images: sentImages,
    };

    const assistantMessageId = userMessageId + 1;
    const requestId = crypto.randomUUID();

    const assistantMessage: ChatMessage = {
      id: assistantMessageId,
      role: "assistant",
      text: "",
    };

    const updatedMessages = [
      ...messages,
      userMessage,
      assistantMessage,
    ];

    const conversation: AIMessage[] = updatedMessages
      .filter((message) => message.id !== assistantMessageId)
      .map((message) => ({
        role: message.role,
        content: message.text,
        images: message.images?.map(({ mimeType, data }) => ({
          mimeType,
          data,
        })),
      }));

    setMessages(updatedMessages);
    setDraft("");
    setAttachments([]);
    setFeedback("");
    setIsError(false);
    setIsGenerating(true);

    let unlisten: (() => void) | undefined;

    try {
      unlisten = await listenToAIStream(requestId, (chunk) => {
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantMessageId
              ? {
                ...message,
                text: message.text + chunk,
              }
              : message,
          ),
        );
      });

      const response = await generateAIResponseStream(
        {
          provider,
          messages: conversation,
          model:
            provider === "openAI"
              ? OPENAI_MODEL
              : provider === "anthropic"
                ? anthropicModel
                : undefined,
          temperature: provider === "anthropic" ? undefined : 0.7,
        },
        requestId,
      );

      setMessages((current) =>
        current.map((message) =>
          message.id === assistantMessageId
            ? {
              ...message,
              text: response.content,
            }
            : message,
        ),
      );
    } catch (error) {
      setFeedback(String(error));
      setIsError(true);
    } finally {
      unlisten?.();
      setIsGenerating(false);
    }
  }

  return (
    <main className="chat-view">
      <div className="chat-toolbar">
        <label htmlFor="chat-provider">
          MOTOR DE IA
        </label>

        <select
          id="chat-provider"
          className="chat-provider-select"
          value={provider}
          onChange={handleProviderChange}
          disabled={loadingConfig || isGenerating}
        >
          <option value="lmStudio">
            LM Studio · Local
          </option>

          <option value="openAI" disabled={!openAIConfigured}>
            OpenAI {!openAIConfigured ? "· Sin API Key" : ""}
          </option>

          <option value="anthropic" disabled={!anthropicConfigured}>
            Claude {!anthropicConfigured ? "· Sin API Key" : ""}
          </option>
        </select>

        {provider === "anthropic" && (
          <select
            className="chat-provider-select"
            value={anthropicModel}
            onChange={handleAnthropicModelChange}
            disabled={
              loadingConfig ||
              isGenerating ||
              anthropicModels.length === 0
            }
            aria-label="Modelo de Claude"
          >
            {anthropicModels.length === 0 ? (
              <option value="">Sin modelos disponibles</option>
            ) : (
              anthropicModels.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))
            )}
          </select>
        )}
        <div className="interview-toolbar">
          <button
            type="button"
            className={`interview-trigger ${interviewEnabled ? "active" : ""}`}
            onClick={() =>
              setInterviewPanelOpen((current) => !current)
            }
            aria-expanded={interviewPanelOpen}
            aria-label="Abrir Interview Mode"
            title="Interview Mode"
          >
            <span aria-hidden="true">◉</span>
          </button>

          {interviewPanelOpen && (
            <section className="interview-panel" aria-label="Interview Mode">
              <div className="interview-panel-heading">
                <div>
                  <span>ENTREVISTA</span>
                  <strong>Interview Mode</strong>
                </div>
                <button
                  type="button"
                  onClick={() => setInterviewPanelOpen(false)}
                  aria-label="Cerrar Interview Mode"
                >
                  ×
                </button>
              </div>

              <label className="interview-skill-label" htmlFor="interview-skill">
                Interview Skill
              </label>
              <textarea
                id="interview-skill"
                className="interview-skill-editor"
                value={interviewSkill}
                onChange={(event) => setInterviewSkill(event.target.value)}
                spellCheck
              />

              <button
                type="button"
                className="interview-save-button"
                onClick={() => void saveInterviewConfiguration()}
                disabled={!interviewSkill.trim() || interviewSkill === savedInterviewSkill}
              >
                Guardar Skill
              </button>

              <div className="interview-switch-row">
                <span>Enable Interview Mode</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={interviewEnabled}
                  className={`interview-switch ${interviewEnabled ? "enabled" : ""}`}
                  onClick={() => void toggleInterviewMode(!interviewEnabled)}
                >
                  <span />
                </button>
              </div>

              <div className={`interview-status ${interviewListeningStatus.toLowerCase()}`}>
                Estado: {interviewListeningStatus}
              </div>
              {interviewError && (
                <div className="interview-error" role="alert">
                  {interviewError}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {messages.length === 0 ? (
        <section className="chat-welcome">
          <div className="chat-avatar">J</div>

          <h1>Canal de conversación</h1>

          <p>
            Escribe aquí tu pregunta. Personal AI utilizará
            el proveedor seleccionado para responderte.
          </p>
        </section>
      ) : (
        <section className="chat-messages" aria-live="polite">
          {messages.map((message) => (
            <div className="chat-message-group" key={message.id}>
              {message.images && message.images.length > 0 && (
                <div className="chat-message-images">
                  {message.images.map((image) => (
                    <img
                      key={image.id}
                      src={image.preview}
                      alt={image.name}
                    />
                  ))}
                </div>
              )}

              {message.text && (
                <div
                  className={`chat-message ${message.role === "assistant" ? "assistant" : ""
                    }`}
                >
                  <MessageContent content={message.text} />
                </div>
              )}
            </div>
          ))}

          {isGenerating && (
            <p className="chat-pending">
              Generando respuesta...
            </p>
          )}
        </section>
      )}

      <form
        className={`chat-composer ${isDragging ? "dragging" : ""}`}
        onSubmit={sendMessage}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragging && (
          <div className="chat-drop-overlay">
            <span>↓</span>
            <p>Suelta tus imágenes aquí</p>
          </div>
        )}

        <div className="chat-status-row">
          <label className="chat-status" htmlFor="chat-input">
            {isGenerating
              ? "Procesando solicitud..."
              : "Canal de conversación"}
          </label>

          <span className="chat-status-provider">
            {provider === "lmStudio"
              ? "LOCAL"
              : provider === "anthropic"
                ? "CLAUDE"
                : "OPENAI"}
          </span>
        </div>

        {feedback && (
          <div
            className={`chat-feedback ${isError ? "error" : ""}`}
            role="status"
          >
            {feedback}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="chat-attachments">
            {attachments.map((image) => (
              <div className="chat-attachment" key={image.id}>
                <img src={image.preview} alt={image.name} />

                <button
                  type="button"
                  className="chat-attachment-remove"
                  onClick={() => removeAttachment(image.id)}
                  aria-label={`Eliminar ${image.name}`}
                  title="Eliminar imagen"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="chat-input-wrap">
          <input
            id="chat-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={handlePaste}
            placeholder="Escribe tu pregunta o suelta una imagen..."
            autoComplete="off"
            disabled={loadingConfig}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_IMAGE_TYPES.join(",")}
            multiple
            hidden
            onChange={handleFileSelection}
          />

          <button
            type="button"
            className="chat-attach-button"
            aria-label="Adjuntar imágenes"
            title="Adjuntar imágenes"
            onClick={() => fileInputRef.current?.click()}
            disabled={isGenerating || loadingConfig}
          >
            <span aria-hidden="true">＋</span>
          </button>

          <button
            type="submit"
            aria-label="Enviar mensaje"
            disabled={
              (!draft.trim() && attachments.length === 0) ||
              isGenerating ||
              loadingConfig
            }
          >
            <span aria-hidden="true">➤</span>
          </button>
        </div>
      </form>
    </main>
  );
}