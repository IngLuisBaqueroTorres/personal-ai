import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

type TranscriptionSegment = {
  start: number;
  end: number;
  text: string;
};

type TranscriptionResult = {
  text: string;
  language: string;
  languageProbability: number;
  segments: TranscriptionSegment[];
};

function formatTimestamp(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds - minutes * 60;
  return `${minutes}:${remaining.toFixed(1).padStart(4, "0")}`;
}

function mergeLiveText(existing: string, incoming: string): string {
  const cleanIncoming = incoming.trim();
  if (!cleanIncoming) return existing;
  if (!existing.trim()) return cleanIncoming;

  const existingWords = existing.trim().split(/\s+/);
  const incomingWords = cleanIncoming.split(/\s+/);
  const maxOverlap = Math.min(existingWords.length, incomingWords.length, 8);

  let overlap = 0;
  for (let size = maxOverlap; size > 0; size -= 1) {
    const left = existingWords.slice(-size).join(" ").toLowerCase().replace(/[^\wáéíóúñü]+/gi, "");
    const right = incomingWords.slice(0, size).join(" ").toLowerCase().replace(/[^\wáéíóúñü]+/gi, "");
    if (left === right) {
      overlap = size;
      break;
    }
  }

  const remainder = incomingWords.slice(overlap).join(" ").trim();
  if (!remainder) return existing.trim();
  return `${existing.trim()} ${remainder}`;
}

function encodeFloat32(samples: number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 4);
  const view = new DataView(buffer);
  let offset = 0;
  for (const sample of samples) {
    view.setFloat32(offset, Math.max(-1, Math.min(1, sample)), true);
    offset += 4;
  }
  return buffer;
}

function resampleTo16Khz(
  input: Float32Array,
  inputSampleRate: number,
): number[] {
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    return [];
  }

  const outputLength = Math.max(
    0,
    Math.round(input.length * 16000 / inputSampleRate),
  );
  const resampled: number[] = new Array(outputLength);

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const inputPosition = outputIndex * inputSampleRate / 16000;
    const leftIndex = Math.floor(inputPosition);
    const rightIndex = Math.min(leftIndex + 1, input.length - 1);
    const fraction = inputPosition - leftIndex;

    if (leftIndex >= input.length) {
      resampled[outputIndex] = 0;
    } else if (rightIndex === leftIndex) {
      resampled[outputIndex] = input[leftIndex];
    } else {
      resampled[outputIndex] =
        input[leftIndex] * (1 - fraction) + input[rightIndex] * fraction;
    }
  }

  return resampled;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const blockSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    const block = bytes.subarray(offset, Math.min(offset + blockSize, bytes.length));
    binary += String.fromCharCode(...block);
  }
  return btoa(binary);
}

export default function VoiceSection() {
  const [audioPath, setAudioPath] = useState("");
  const [audioName, setAudioName] = useState("");
  const [model, setModel] = useState("large-v3-turbo");
  const [device, setDevice] = useState("auto");
  const [language, setLanguage] = useState("es");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TranscriptionResult | null>(null);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [microphoneId, setMicrophoneId] = useState("");
  const [listening, setListening] = useState(false);
  const [liveStatus, setLiveStatus] = useState("Detenido");
  const [liveText, setLiveText] = useState("");
  const [liveError, setLiveError] = useState("");
  const [remoteListening, setRemoteListening] = useState(false);
  const [remoteStatus, setRemoteStatus] = useState("Detenido");
  const [remoteText, setRemoteText] = useState("");
  const [remoteError, setRemoteError] = useState("");
  const [microphoneMetrics, setMicrophoneMetrics] = useState("");
  const [remoteMetrics, setRemoteMetrics] = useState("");
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pendingRef = useRef<number[]>([]);
  const overlapRef = useRef<number[]>([]);
  const elapsedRef = useRef(0);
  const chunkSequenceRef = useRef(0);
  const inFlightRef = useRef(0);
  const preRollRef = useRef<number[]>([]);
  const voiceBufferRef = useRef<number[]>([]);
  const voiceActiveRef = useRef(false);
  const silenceSecondsRef = useRef(0);
  const segmentSecondsRef = useRef(0);
  const sessionIdRef = useRef("");
  const stoppingRef = useRef(false);
  const restartAttemptedRef = useRef(false);

  useEffect(() => {
    let unlistenMicrophone: UnlistenFn | undefined;
    let unlistenRemote: UnlistenFn | undefined;

    async function loadMicrophones() {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) {
          setLiveError("Este entorno no admite enumeración de dispositivos.");
          return;
        }
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((device) => device.kind === "audioinput");
        setMicrophones(inputs);
        setMicrophoneId((current) => current || inputs[0]?.deviceId || "");
      } catch (caught) {
        setLiveError(caught instanceof Error ? caught.message : "No se pudieron enumerar los micrófonos.");
      }
    }

    listen<Record<string, unknown>>("microphone-transcription", (event) => {
      const payload = event.payload;
      if (payload.type === "status") {
        if (payload.state === "preparing_model") setLiveStatus("Preparando modelo");
        if (payload.state === "processing") setLiveStatus("Procesando");
        return;
      }
      if (payload.type === "ready") {
        setLiveStatus("Escuchando");
        return;
      }
      if (payload.type === "error") {
        const message = String(payload.error || "El trabajador de transcripción falló.");
        setLiveError(message);
        setLiveStatus("Error");
        if (
          payload.critical === true
          && !restartAttemptedRef.current
        ) {
          restartAttemptedRef.current = true;
          void stopListening().finally(() => {
            void startListening();
          });
        }
        return;
      }
      if (payload.type !== "result") {
        return;
      }
      const chunkId = String(payload.chunkId || "");
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (sessionIdRef.current && !chunkId.startsWith(`${sessionIdRef.current}:`)) {
        return;
      }

      const transcription = payload.result as TranscriptionResult | undefined;
      if (transcription?.text) {
        setLiveText((existing) => mergeLiveText(existing, transcription.text));
        setLiveStatus("Reconocido");
      }
      const performance = payload.performance as Record<string, unknown> | undefined;
      if (performance) {
        setMicrophoneMetrics(
          `cola ${String(performance.queueWaitMs ?? "-")} ms · inferencia ${String(performance.inferenceMs ?? "-")} ms`,
        );
      }
    }).then((listener) => {
      unlistenMicrophone = listener;
    });

    listen<Record<string, unknown>>("remote-audio-transcription", (event) => {
      const payload = event.payload;
      if (payload.type === "status") {
        if (payload.state === "starting") setRemoteStatus("Iniciando...");
        if (payload.state === "ready") setRemoteStatus("Escuchando");
        if (payload.state === "listening") setRemoteStatus("Escuchando");
        if (payload.state === "stopped") setRemoteStatus("Detenido");
        if (payload.state === "device_changed") {
          setRemoteStatus("Cambiando dispositivo");
          setRemoteError("El dispositivo de salida predeterminado cambió.");
        }
        if (payload.state === "backpressure") {
          setRemoteStatus("Procesando");
          setRemoteError(String(payload.error || "Demasiados fragmentos pendientes."));
        }
        return;
      }
      if (payload.type === "ready") {
        setRemoteStatus("Escuchando");
        return;
      }
      if (payload.type === "error") {
        setRemoteError(String(payload.error || "Error en el audio remoto."));
        setRemoteStatus("Error");
        return;
      }
      if (payload.type !== "result") return;
      const transcription = payload.result as TranscriptionResult | undefined;
      if (transcription?.text) {
        setRemoteText((existing) =>
          mergeLiveText(existing, transcription.text),
        );
        setRemoteStatus("Reconocido");
      }
      const performance = payload.performance as Record<string, unknown> | undefined;
      if (performance) {
        setRemoteMetrics(
          `cola ${String(performance.queueWaitMs ?? "-")} ms · inferencia ${String(performance.inferenceMs ?? "-")} ms`,
        );
      }
    }).then((listener) => {
      unlistenRemote = listener;
    });

    loadMicrophones();
    const deviceListener = () => loadMicrophones();
    navigator.mediaDevices?.addEventListener("devicechange", deviceListener);

    return () => {
      unlistenMicrophone?.();
      unlistenRemote?.();
      navigator.mediaDevices?.removeEventListener("devicechange", deviceListener);
      processorRef.current?.disconnect();
      sourceRef.current?.disconnect();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
      }
      processorRef.current = null;
      sourceRef.current = null;
      streamRef.current = null;
      audioContextRef.current = null;
      void invoke("stop_microphone_transcription").catch(() => undefined);
      void invoke("stop_remote_loopback").catch(() => undefined);
      void invoke("stop_whisper_worker").catch(() => undefined);
    };
  }, []);

  async function selectAudio() {
    const selected = await open({
      multiple: false,
      directory: false,
      title: "Seleccionar archivo de audio",
      filters: [
        {
          name: "Audio",
          extensions: ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "webm"],
        },
      ],
    });

    if (typeof selected === "string") {
      setAudioPath(selected);
      setAudioName(selected.split(/[\\/]/).pop() || selected);
      setError("");
      setResult(null);
    }
  }

  async function transcribe() {
    if (!audioPath) {
      setError("Selecciona un archivo de audio.");
      return;
    }

    setLoading(true);
    setError("");
    setResult(null);

    try {
      const transcription = await invoke<TranscriptionResult>(
        "transcribe_audio_file",
        {
          audioPath,
          model: model.trim(),
          device,
          language: language === "auto" ? null : language,
        },
      );
      setResult(transcription);
    } catch (caught) {
      setError(
        typeof caught === "string"
          ? caught
          : "No se pudo completar la transcripción.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function stopListening() {
    stoppingRef.current = true;
    if (
      voiceActiveRef.current &&
      segmentSecondsRef.current >= 0.15 &&
      inFlightRef.current < 3
    ) {
      const segment = [...voiceBufferRef.current];
      inFlightRef.current += 1;
      const chunkId = `${sessionIdRef.current}:${chunkSequenceRef.current}`;
      chunkSequenceRef.current += 1;
      const pcm = encodeFloat32(segment);
      const captureReadyMs = Date.now();
      void invoke("send_microphone_audio_chunk", {
        pcmBase64: arrayBufferToBase64(pcm),
        chunkId,
        chunkStart: Math.max(0, elapsedRef.current - segmentSecondsRef.current),
        sessionId: sessionIdRef.current,
        sampleRate: 16000,
        channels: 1,
        captureReadyMs,
      }).then(() => {
        const tailLength = Math.min(
          voiceBufferRef.current.length,
          16000 * 0.6,
        );
        voiceBufferRef.current =
          voiceBufferRef.current.slice(-tailLength);
        segmentSecondsRef.current =
          voiceBufferRef.current.length / 16000;
      }).catch((caught) => {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        setLiveError(
          typeof caught === "string"
            ? caught
            : "No se pudo enviar el fragmento pendiente.",
        );
      });
    }
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      await audioContextRef.current.close();
    }

    processorRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    audioContextRef.current = null;
    pendingRef.current = [];
    overlapRef.current = [];
    elapsedRef.current = 0;
    chunkSequenceRef.current = 0;
    inFlightRef.current = 0;
    preRollRef.current = [];
    voiceBufferRef.current = [];
    voiceActiveRef.current = false;
    silenceSecondsRef.current = 0;
    segmentSecondsRef.current = 0;
    setListening(false);
    setLiveStatus("Detenido");

    try {
      await invoke("stop_microphone_transcription");
    } catch (caught) {
      setLiveError(
        typeof caught === "string"
          ? caught
          : "No se pudo detener el trabajador de transcripción.",
      );
    }
  }

  async function startListening() {
    setLiveError("");
    setLiveStatus("Iniciando...");
    setListening(true);
    stoppingRef.current = false;
    restartAttemptedRef.current = false;
    sessionIdRef.current = `dictation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pendingRef.current = [];
    overlapRef.current = [];
    elapsedRef.current = 0;
    chunkSequenceRef.current = 0;
    inFlightRef.current = 0;
    preRollRef.current = [];
    voiceBufferRef.current = [];
    voiceActiveRef.current = false;
    silenceSecondsRef.current = 0;
    segmentSecondsRef.current = 0;

    try {
      await invoke("start_microphone_transcription", {
        model: model.trim(),
        device,
        language: language === "auto" ? null : language,
      });

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Captura de micrófono no disponible en este entorno.");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: microphoneId
          ? {
              deviceId: { exact: microphoneId },
              channelCount: { ideal: 1 },
              sampleRate: { ideal: 16000 },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : {
              channelCount: { ideal: 1 },
              sampleRate: { ideal: 16000 },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
        video: false,
      });
      streamRef.current = stream;

      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (event) => {
        if (!streamRef.current || stoppingRef.current) return;

        const input = event.inputBuffer.getChannelData(0);
        const resampled = resampleTo16Khz(input, audioContext.sampleRate);
        for (const sample of resampled) {
          pendingRef.current.push(sample);
        }

        while (pendingRef.current.length > 0) {
          const sample = pendingRef.current.shift();
          if (sample === undefined) break;
          preRollRef.current.push(sample);
          if (preRollRef.current.length > 16000 * 0.3) {
            preRollRef.current.shift();
          }

          const windowSize = 512;
          const recent = pendingRef.current.length >= windowSize
            ? pendingRef.current.slice(0, windowSize)
            : [sample];
          let sumSquares = 0;
          for (const value of recent) sumSquares += value * value;
          const rms = Math.sqrt(sumSquares / recent.length);
          const isVoice = rms >= 0.012;

          if (isVoice) {
            if (!voiceActiveRef.current) {
              voiceBufferRef.current = [...preRollRef.current];
              voiceActiveRef.current = true;
              silenceSecondsRef.current = 0;
              segmentSecondsRef.current = voiceBufferRef.current.length / 16000;
              setLiveStatus("Escuchando");
            }
            voiceBufferRef.current.push(sample);
            segmentSecondsRef.current = voiceBufferRef.current.length / 16000;
            silenceSecondsRef.current = 0;

            if (
              segmentSecondsRef.current >= 2.5 &&
              inFlightRef.current < 3
            ) {
              const segment = [...voiceBufferRef.current];
              inFlightRef.current += 1;
              const chunkId = `${sessionIdRef.current}:${chunkSequenceRef.current}`;
              chunkSequenceRef.current += 1;
              const pcm = encodeFloat32(segment);
              const captureReadyMs = Date.now();
              void invoke("send_microphone_audio_chunk", {
                pcmBase64: arrayBufferToBase64(pcm),
                chunkId,
                chunkStart: Math.max(0, elapsedRef.current - segmentSecondsRef.current),
                sessionId: sessionIdRef.current,
                sampleRate: 16000,
                channels: 1,
                captureReadyMs,
              }).catch((caught) => {
                inFlightRef.current = Math.max(0, inFlightRef.current - 1);
                setLiveError(
                  typeof caught === "string"
                    ? caught
                    : "No se pudo enviar el fragmento de audio.",
                );
              });
            }
          } else if (voiceActiveRef.current) {
            silenceSecondsRef.current += 1 / 16000;
            voiceBufferRef.current.push(sample);
            segmentSecondsRef.current = voiceBufferRef.current.length / 16000;

            if (
              silenceSecondsRef.current >= 1.6 &&
              segmentSecondsRef.current >= 0.15
            ) {
              const segment = voiceBufferRef.current;
              if (segmentSecondsRef.current <= 120 && inFlightRef.current < 3) {
                inFlightRef.current += 1;
                const chunkId = `${sessionIdRef.current}:${chunkSequenceRef.current}`;
                chunkSequenceRef.current += 1;
                const pcm = encodeFloat32(segment);
                const captureReadyMs = Date.now();
                void invoke("send_microphone_audio_chunk", {
                  pcmBase64: arrayBufferToBase64(pcm),
                  chunkId,
                  chunkStart: Math.max(0, elapsedRef.current - segmentSecondsRef.current),
                  sessionId: sessionIdRef.current,
                  sampleRate: 16000,
                  channels: 1,
                  captureReadyMs,
                }).catch((caught) => {
                  inFlightRef.current = Math.max(0, inFlightRef.current - 1);
                  setLiveError(
                    typeof caught === "string"
                      ? caught
                      : "No se pudo enviar el fragmento de audio.",
                  );
                });
              }
              voiceBufferRef.current = [];
              voiceActiveRef.current = false;
              silenceSecondsRef.current = 0;
              segmentSecondsRef.current = 0;
            }
          }

          if (
            voiceActiveRef.current &&
            segmentSecondsRef.current >= 120 &&
            inFlightRef.current < 3
          ) {
            const segment = voiceBufferRef.current;
            inFlightRef.current += 1;
            const chunkId = `${sessionIdRef.current}:${chunkSequenceRef.current}`;
            chunkSequenceRef.current += 1;
            const pcm = encodeFloat32(segment);
            const captureReadyMs = Date.now();
            void invoke("send_microphone_audio_chunk", {
              pcmBase64: arrayBufferToBase64(pcm),
              chunkId,
              chunkStart: elapsedRef.current - 120,
              sessionId: sessionIdRef.current,
              sampleRate: 16000,
              channels: 1,
              captureReadyMs,
            }).catch((caught) => {
              inFlightRef.current = Math.max(0, inFlightRef.current - 1);
              setLiveError(
                typeof caught === "string"
                  ? caught
                  : "No se pudo enviar el fragmento de audio.",
              );
            });
            voiceBufferRef.current = [];
            voiceActiveRef.current = false;
            silenceSecondsRef.current = 0;
            segmentSecondsRef.current = 0;
          }

          elapsedRef.current += 1 / 16000;
        }
      };

      source.connect(processor);
      processor.connect(audioContext.destination);

      stream.getAudioTracks().forEach((track) => {
        track.addEventListener("ended", () => {
          setLiveError("El micrófono se desconectó.");
          void stopListening();
        }, { once: true });
      });
    } catch (caught) {
      await stopListening();
      setLiveError(
        typeof caught === "string"
          ? caught
          : "No se pudo iniciar el micrófono.",
      );
    }
  }

  async function startRemoteListening() {
    setRemoteError("");
    setRemoteStatus("Iniciando...");
    setRemoteListening(true);
    try {
      await invoke("start_remote_loopback");
    } catch (caught) {
      setRemoteListening(false);
      setRemoteStatus("Error");
      setRemoteError(
        typeof caught === "string"
          ? caught
          : "No se pudo iniciar la captura de audio remoto.",
      );
    }
  }

  async function stopRemoteListening() {
    setRemoteListening(false);
    setRemoteStatus("Detenido");
    try {
      await invoke("stop_remote_loopback");
    } catch (caught) {
      setRemoteError(
        typeof caught === "string"
          ? caught
          : "No se pudo detener la captura de audio remoto.",
      );
    }
  }

  return (
    <div className="settings-page transcription-page">
      <span className="eyebrow">TRANSCRIPCIÓN LOCAL</span>
      <h1>Whisper</h1>
      <p className="page-description">
        Transcribe un archivo de audio con el modelo local Faster-Whisper.
      </p>

      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-icon">◖</span>
          <div>
            <h3>Archivo y configuración</h3>
            <p>El archivo seleccionado no se envía a ningún proveedor de IA.</p>
          </div>
        </div>

        <div className="transcription-controls">
          <button type="button" className="primary-button" onClick={selectAudio}>
            Seleccionar archivo
          </button>
          <div className="selected-file" title={audioPath}>
            {audioName || "Ningún archivo seleccionado"}
          </div>

          <label>
            Modelo
            <select value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="tiny">tiny</option>
              <option value="base">base</option>
              <option value="small">small</option>
              <option value="medium">medium</option>
              <option value="large-v3">large-v3</option>
              <option value="large-v3-turbo">large-v3-turbo</option>
            </select>
          </label>
          <label>
            Idioma
            <select value={language} onChange={(event) => setLanguage(event.target.value)}>
              <option value="auto">Automático</option>
              <option value="es">Español</option>
              <option value="en">English</option>
            </select>
          </label>
          <label>
            Ejecución
            <select value={device} onChange={(event) => setDevice(event.target.value)}>
              <option value="auto">Automática (GPU/CPU)</option>
              <option value="cuda">CUDA</option>
              <option value="cpu">CPU</option>
            </select>
          </label>
        </div>

        <button
          type="button"
          className="primary-button transcription-submit"
          onClick={transcribe}
          disabled={loading}
        >
          {loading ? "Transcribiendo..." : "Transcribir archivo"}
        </button>
      </div>

      {error && <div className="transcription-error">{error}</div>}

      <div className="settings-card live-transcription-card">
        <div className="settings-card-heading">
          <span className="settings-icon">●</span>
          <div>
            <h3>Micrófono en vivo</h3>
            <p>Captura solamente el micrófono seleccionado.</p>
          </div>
        </div>

        <div className="live-controls">
          <label>
            Micrófono
            <select
              value={microphoneId}
              onChange={(event) => setMicrophoneId(event.target.value)}
              disabled={listening}
            >
              {microphones.map((microphone) => (
                <option key={microphone.deviceId} value={microphone.deviceId}>
                  {microphone.label || `Micrófono ${microphone.deviceId.slice(0, 8)}`}
                </option>
              ))}
            </select>
          </label>
          {!listening ? (
            <button type="button" className="primary-button" onClick={startListening}>
              Comenzar a escuchar
            </button>
          ) : (
            <button type="button" className="primary-button stop-button" onClick={stopListening}>
              Detener
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setLiveText("")}
            disabled={!liveText}
          >
            Limpiar
          </button>
        </div>

        <div className={`live-status ${listening ? "active" : ""}`}>
          <span />
          {liveStatus}
        </div>
        {microphoneMetrics && (
          <div className="live-status">{microphoneMetrics}</div>
        )}
        {liveError && <div className="transcription-error">{liveError}</div>}
        <textarea
          className="live-transcription-text"
          value={liveText}
          readOnly
          placeholder="La transcripción en vivo aparecerá aquí..."
        />
      </div>

      <div className="settings-card remote-transcription-card">
        <div className="settings-card-heading">
          <span className="settings-icon">⌁</span>
          <div>
            <h3>Audio remoto de Windows</h3>
            <p>Captura solamente la salida de audio predeterminada mediante WASAPI Loopback.</p>
          </div>
        </div>

        <div className="remote-controls">
          {!remoteListening ? (
            <button type="button" className="primary-button" onClick={startRemoteListening}>
              Iniciar audio remoto
            </button>
          ) : (
            <button type="button" className="primary-button stop-button" onClick={stopRemoteListening}>
              Detener audio remoto
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setRemoteText("")}
            disabled={!remoteText}
          >
            Limpiar
          </button>
        </div>

        <div className={`live-status ${remoteListening ? "active" : ""}`}>
          <span />
          {remoteStatus}
        </div>
        {remoteMetrics && (
          <div className="live-status">{remoteMetrics}</div>
        )}
        {remoteError && <div className="transcription-error">{remoteError}</div>}
        <textarea
          className="live-transcription-text"
          value={remoteText}
          readOnly
          placeholder="La transcripción del audio remoto aparecerá aquí..."
        />
      </div>

      {result && (
        <div className="settings-card transcription-result">
          <div className="transcription-meta">
            <span>{result.language || "desconocido"}</span>
            <span>{Math.round(result.languageProbability * 100)}% confianza</span>
          </div>
          <p className="transcription-text">{result.text || "No se encontró texto audible."}</p>
          {result.segments.length > 0 && (
            <div className="segment-list">
              {result.segments.map((segment, index) => (
                <div className="segment-row" key={`${segment.start}-${index}`}>
                  <span>{formatTimestamp(segment.start)} - {formatTimestamp(segment.end)}</span>
                  <p>{segment.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
