
import { useEffect, useState } from "react";
import {
  getLMStudioModels,
  getLMStudioUrl,
  saveLMStudioUrl,
  getLMStudioModel,
  saveLMStudioModel,
  saveProviderCredential,
  deleteProviderCredential,
  hasProviderCredential,
  getMaxOutputTokens,
  saveMaxOutputTokens,
  type AIProvider,
} from "../services/aiService";
import "./ModelsSection.css";

type CloudProvider = Exclude<AIProvider, "lmStudio">;

const cloudProviders: {
  id: CloudProvider;
  name: string;
  description: string;
  icon: string;
}[] = [
    {
      id: "openAI",
      name: "OpenAI",
      description: "GPT models",
      icon: "◎",
    },
    {
      id: "anthropic",
      name: "Claude",
      description: "Anthropic AI",
      icon: "✳",
    },
    {
      id: "gemini",
      name: "Gemini",
      description: "Google AI",
      icon: "✧",
    },
    {
      id: "grok",
      name: "Grok",
      description: "xAI",
      icon: "𝕏",
    },
  ];

export default function ModelsSection() {
  const [url, setUrl] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState("");

  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connected, setConnected] = useState(false);

  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  const [apiKeys, setApiKeys] = useState<
    Record<CloudProvider, string>
  >({
    openAI: "",
    anthropic: "",
    gemini: "",
    grok: "",
  });

  const [credentialStatus, setCredentialStatus] = useState<
    Partial<Record<CloudProvider, string>>
  >({});

  const [processingProvider, setProcessingProvider] =
    useState<CloudProvider | null>(null);

  const [maxOutputTokens, setMaxOutputTokens] = useState(2048);
  const [savingTokens, setSavingTokens] = useState(false);
  const [tokenMessage, setTokenMessage] = useState("");
  const [tokenError, setTokenError] = useState(false);
  // Restaurar configuración de LM Studio.
  useEffect(() => {
    let active = true;

    Promise.all([
      getLMStudioUrl(),
      getLMStudioModel(),
      getMaxOutputTokens(),
    ])
      .then(([savedUrl, savedModel, savedTokens]) => {
        if (!active) return;

        setUrl(savedUrl);
        setSelectedModel(savedModel ?? "");
        setMaxOutputTokens(savedTokens);
      })
      .catch((error) => {
        if (active) {
          setMessage(String(error));
          setIsError(true);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Consultar qué proveedores tienen credenciales guardadas.
  useEffect(() => {
    let active = true;

    async function loadCredentialStatus() {
      const results = await Promise.all(
        cloudProviders.map(async (provider) => {
          try {
            const exists = await hasProviderCredential(provider.id);

            return [provider.id, exists] as const;
          } catch {
            return [provider.id, false] as const;
          }
        }),
      );

      if (!active) return;

      setCredentialStatus(
        Object.fromEntries(
          results.map(([provider, exists]) => [
            provider,
            exists ? "API Key guardada" : "Sin configurar",
          ]),
        ),
      );
    }

    loadCredentialStatus();

    return () => {
      active = false;
    };
  }, []);

  // Guardar dirección de LM Studio.
  async function handleSave() {
    setSaving(true);
    setMessage("");
    setIsError(false);

    try {
      await saveLMStudioUrl(url);

      setUrl(url.trim().replace(/\/+$/, ""));
      setMessage("Dirección guardada correctamente.");
    } catch (error) {
      setMessage(String(error));
      setIsError(true);
    } finally {
      setSaving(false);
    }
  }

  // Comprobar conexión y consultar modelos.
  async function handleConnect() {
    setConnecting(true);
    setMessage("");
    setIsError(false);
    setConnected(false);
    setModels([]);

    try {
      const result = await getLMStudioModels(url);

      setModels(result);
      setConnected(true);

      if (result.length === 0) {
        setSelectedModel("");
        setMessage(
          "Conexión exitosa, pero no hay modelos disponibles.",
        );
        return;
      }

      const savedModel = await getLMStudioModel();

      if (savedModel && result.includes(savedModel)) {
        setSelectedModel(savedModel);

        setMessage(
          `${result.length} modelo(s) disponible(s). Modelo predeterminado restaurado.`,
        );
      } else {
        const fallbackModel = result[0];

        setSelectedModel(fallbackModel);
        await saveLMStudioModel(fallbackModel);

        setMessage(
          savedModel
            ? `El modelo anterior ya no está disponible. Se seleccionó ${fallbackModel}.`
            : `${result.length} modelo(s) disponible(s). Se seleccionó ${fallbackModel}.`,
        );
      }
    } catch (error) {
      setMessage(String(error));
      setIsError(true);
    } finally {
      setConnecting(false);
    }
  }

  // Cambiar modelo predeterminado.
  async function handleModelChange(model: string) {
    setSelectedModel(model);
    setMessage("");
    setIsError(false);

    try {
      await saveLMStudioModel(model);
      setMessage("Modelo predeterminado guardado correctamente.");
    } catch (error) {
      setMessage(String(error));
      setIsError(true);
    }
  }

  // Guardar API Key.
  async function handleSaveCredential(provider: CloudProvider) {
    const secret = apiKeys[provider].trim();

    if (!secret) {
      setCredentialStatus((previous) => ({
        ...previous,
        [provider]: "Introduce una API Key.",
      }));
      return;
    }

    setProcessingProvider(provider);

    try {
      await saveProviderCredential(provider, secret);

      setApiKeys((previous) => ({
        ...previous,
        [provider]: "",
      }));

      setCredentialStatus((previous) => ({
        ...previous,
        [provider]: "API Key guardada",
      }));
    } catch (error) {
      setCredentialStatus((previous) => ({
        ...previous,
        [provider]: String(error),
      }));
    } finally {
      setProcessingProvider(null);
    }
  }

  // Eliminar API Key.
  async function handleDeleteCredential(provider: CloudProvider) {
    setProcessingProvider(provider);

    try {
      await deleteProviderCredential(provider);

      setApiKeys((previous) => ({
        ...previous,
        [provider]: "",
      }));

      setCredentialStatus((previous) => ({
        ...previous,
        [provider]: "Sin configurar",
      }));
    } catch (error) {
      setCredentialStatus((previous) => ({
        ...previous,
        [provider]: String(error),
      }));
    } finally {
      setProcessingProvider(null);
    }
  }

  async function handleSaveMaxOutputTokens() {
    if (
      !Number.isInteger(maxOutputTokens) ||
      maxOutputTokens < 256 ||
      maxOutputTokens > 32768
    ) {
      setTokenMessage("El límite debe estar entre 256 y 32768 tokens.");
      setTokenError(true);
      return;
    }

    setSavingTokens(true);
    setTokenMessage("");
    setTokenError(false);

    try {
      await saveMaxOutputTokens(maxOutputTokens);
      setTokenMessage("Límite de tokens guardado correctamente.");
    } catch (error) {
      setTokenMessage(String(error));
      setTokenError(true);
    } finally {
      setSavingTokens(false);
    }
  }
  return (
    <section className="models-section">
      <header className="models-header">
        <div>
          <span className="models-eyebrow">
            INTELLIGENCE / CONFIGURATION
          </span>

          <h1>Modelos de IA</h1>

          <p>
            Administra tus proveedores y motores de inteligencia artificial.
          </p>
        </div>

        <div className="models-status">
          <span className="models-status-dot" />
          {connected ? "Proveedor conectado" : "Configuración local"}
        </div>
      </header>

      <div className="models-content">
        {/* Proveedores disponibles */}

        <section>
          <div className="models-block-header">
            <h2>Proveedores</h2>
            <span>LM Studio + {cloudProviders.length} proveedores</span>
          </div>

          <div className="models-provider-grid">
            <div className="models-provider-card active">
              <div className="models-provider-icon">◈</div>

              <div className="models-provider-info">
                <strong>LM Studio</strong>
                <span>Servidor local de modelos</span>
              </div>

              <span
                className={`models-provider-state ${connected ? "available" : ""
                  }`}
              >
                {connected ? "Conectado" : "Local"}
              </span>
            </div>

            {cloudProviders.map((provider) => (
              <div
                className="models-provider-card"
                key={provider.id}
              >
                <div className="models-provider-icon">
                  {provider.icon}
                </div>

                <div className="models-provider-info">
                  <strong>{provider.name}</strong>
                  <span>{provider.description}</span>
                </div>

                <span
                  className={`models-provider-state ${credentialStatus[provider.id] === "API Key guardada"
                    ? "available"
                    : ""
                    }`}
                >
                  {credentialStatus[provider.id] ?? "Consultando..."}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Configuración de LM Studio */}

        <section>
          <div className="models-block-header">
            <h2>Configuración del proveedor</h2>
            <span>Conexión local</span>
          </div>

          <div className="models-config-card">
            <div className="models-config-header">
              <div className="models-config-title">
                <div className="models-provider-icon">◈</div>

                <div>
                  <h3>LM Studio</h3>
                  <p>
                    Conecta con tu servidor local de modelos.
                  </p>
                </div>
              </div>

              <span
                className={`models-provider-state ${connected ? "available" : ""
                  }`}
              >
                {connected ? "● Conectado" : "○ Sin verificar"}
              </span>
            </div>

            <div className="models-field">
              <label htmlFor="lm-studio-url">
                DIRECCIÓN DEL SERVIDOR
              </label>

              <div className="models-input-wrapper">
                <span>⌘</span>

                <input
                  id="lm-studio-url"
                  type="url"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setConnected(false);
                  }}
                  placeholder="http://localhost:1235/v1"
                  disabled={loading}
                />
              </div>
            </div>

            {models.length > 0 && (
              <div className="models-field">
                <label htmlFor="lm-studio-model">
                  MODELO DISPONIBLE
                </label>

                <select
                  id="lm-studio-model"
                  className="models-select"
                  value={selectedModel}
                  onChange={(event) =>
                    handleModelChange(event.target.value)
                  }
                >
                  {models.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="models-actions">
              <button
                className="models-button"
                onClick={handleSave}
                disabled={loading || saving}
              >
                {saving ? "Guardando..." : "Guardar dirección"}
              </button>

              <button
                className="models-button primary"
                onClick={handleConnect}
                disabled={
                  loading || connecting || !url.trim()
                }
              >
                {connecting
                  ? "Conectando..."
                  : "↗ Comprobar conexión"}
              </button>
            </div>

            {message && (
              <div
                className={`models-feedback ${isError ? "error" : ""
                  }`}
                role="status"
              >
                <span>{isError ? "!" : "✓"}</span>
                {message}
              </div>
            )}

            {!models.length && !message && (
              <div className="models-empty">
                Comprueba la conexión para consultar los modelos disponibles.
              </div>
            )}
          </div>
        </section>

        {/* Configuración global de generación */}

        <section>
          <div className="models-block-header">
            <h2>Generación de respuestas</h2>
            <span>Configuración global</span>
          </div>

          <div className="models-config-card">
            <div className="models-config-header">
              <div>
                <h3>Límite de tokens de salida</h3>
                <p>
                  Controla la longitud máxima de las respuestas de todos los proveedores.
                </p>
              </div>
            </div>

            <div className="models-field">
              <label htmlFor="max-output-tokens">
                MÁXIMO DE TOKENS
              </label>

              <input
                id="max-output-tokens"
                type="number"
                min={256}
                max={32768}
                step={256}
                value={maxOutputTokens}
                onChange={(event) =>
                  setMaxOutputTokens(Number(event.target.value))
                }
                disabled={loading || savingTokens}
              />

              <small>
                Rango permitido: 256 – 32768 tokens. Valor predeterminado: 2048.
              </small>
            </div>

            <div className="models-actions">
              <button
                className="models-button primary"
                onClick={handleSaveMaxOutputTokens}
                disabled={loading || savingTokens}
              >
                {savingTokens ? "Guardando..." : "Guardar límite"}
              </button>
            </div>

            {tokenMessage && (
              <div
                className={`models-feedback ${tokenError ? "error" : ""}`}
                role="status"
              >
                <span>{tokenError ? "!" : "✓"}</span>
                {tokenMessage}
              </div>
            )}
          </div>
        </section>
        {/* Configuración de proveedores en la nube */}

        <section>
          <div className="models-block-header">
            <h2>Proveedores en la nube</h2>
            <span>Credenciales seguras</span>
          </div>

          <div className="models-cloud-grid">
            {cloudProviders.map((provider) => (
              <div
                className="models-cloud-card"
                key={provider.id}
              >
                <div className="models-config-title">
                  <div className="models-provider-icon">
                    {provider.icon}
                  </div>

                  <div>
                    <h3>{provider.name}</h3>
                    <p>{provider.description}</p>
                  </div>
                </div>

                <div className="models-field">
                  <label htmlFor={`api-key-${provider.id}`}>
                    API KEY
                  </label>

                  <input
                    id={`api-key-${provider.id}`}
                    type="password"
                    autoComplete="off"
                    value={apiKeys[provider.id]}
                    placeholder="Introduce tu API Key"
                    onChange={(event) => {
                      setApiKeys((previous) => ({
                        ...previous,
                        [provider.id]: event.target.value,
                      }));
                    }}
                    disabled={
                      processingProvider === provider.id
                    }
                  />
                </div>

                <div className="models-actions">
                  <button
                    className="models-button primary"
                    onClick={() =>
                      handleSaveCredential(provider.id)
                    }
                    disabled={
                      processingProvider === provider.id ||
                      !apiKeys[provider.id].trim()
                    }
                  >
                    {processingProvider === provider.id
                      ? "Procesando..."
                      : "Guardar clave"}
                  </button>

                  <button
                    className="models-button"
                    onClick={() =>
                      handleDeleteCredential(provider.id)
                    }
                    disabled={
                      processingProvider === provider.id
                    }
                  >
                    Eliminar
                  </button>
                </div>

                <div className="models-feedback" role="status">
                  {credentialStatus[provider.id] ?? "Consultando credencial..."}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
