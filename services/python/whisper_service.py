import os
import logging
import site
import sys
import unicodedata
from functools import lru_cache
from glob import glob
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

logger = logging.getLogger("personal-ai.whisper")
_CUDA_DLL_HANDLES = []


def is_low_evidence_segment(segment: Any) -> bool:
    no_speech_prob = getattr(segment, "no_speech_prob", 0.0)
    avg_logprob = getattr(segment, "avg_logprob", None)

    if no_speech_prob is not None and float(no_speech_prob) >= 0.60:
        return True
    if avg_logprob is not None and float(avg_logprob) <= -1.20:
        return True
    return False


def remove_repeated_transcription_phrases(text: str) -> str:
    text = unicodedata.normalize("NFC", " ".join(text.split()))
    words = text.split()
    if len(words) < 6:
        return text

    normalized = [
        word.lower().strip(".,!?;:\"'()[]{}")
        for word in words
    ]

    for phrase_size in range(3, min(8, len(normalized)) + 1):
        occurrences: dict[str, int] = {}
        for index in range(0, len(normalized) - phrase_size + 1):
            phrase = " ".join(normalized[index:index + phrase_size])
            occurrences[phrase] = occurrences.get(phrase, 0) + 1
        if any(count >= 3 for count in occurrences.values()):
            return ""

    counts: dict[str, int] = {}
    for word in normalized:
        if word:
            counts[word] = counts.get(word, 0) + 1
    if counts:
        most_repeated = max(counts.values())
        if len(normalized) >= 12 and most_repeated / len(normalized) >= 0.35:
            return ""

    return text


def prepare_cuda_dll_paths() -> list[str]:
    if sys.platform != "win32":
        return []

    bin_dirs: list[str] = []
    for site_dir in site.getsitepackages():
        bin_dirs.extend(
            os.path.dirname(path)
            for path in glob(os.path.join(site_dir, "nvidia", "*", "bin", "*.dll"))
        )

    for bin_dir in sorted(set(bin_dirs)):
        os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")
        if hasattr(os, "add_dll_directory"):
            _CUDA_DLL_HANDLES.append(os.add_dll_directory(bin_dir))
    return sorted(set(bin_dirs))


prepare_cuda_dll_paths()

from faster_whisper import WhisperModel


class TranscriptionError(Exception):
    pass


class ModelLoadError(TranscriptionError):
    pass


def _configured_value(name: str, default: str) -> str:
    value = os.getenv(name, default).strip()
    return value or default


def resolve_device(requested: Optional[str] = None) -> str:
    device = (requested or _configured_value("PERSONAL_AI_WHISPER_DEVICE", "auto")).lower()
    if device not in {"auto", "cuda", "cpu"}:
        raise TranscriptionError(f"Dispositivo Whisper no válido: {device}")

    if device == "cpu":
        return "cpu"

    try:
        import ctranslate2
        cuda_available = ctranslate2.get_cuda_device_count() > 0
    except Exception as error:
        logger.warning("No se pudo detectar CUDA: %s", error)
        cuda_available = False

    if device == "cuda" and not cuda_available:
        logger.warning("CUDA fue solicitado, pero no está disponible; usando CPU")
        return "cpu"
    return "cuda" if cuda_available else "cpu"


@lru_cache(maxsize=2)
def load_model(model_name: str, device: str, compute_type: str) -> WhisperModel:
    logger.info(
        "Cargando modelo Whisper '%s' en %s con compute_type=%s",
        model_name,
        device,
        compute_type,
    )
    try:
        return WhisperModel(model_name, device=device, compute_type=compute_type)
    except Exception as error:
        if device == "cuda":
            logger.warning("Falló la carga en CUDA; intentando CPU: %s", error)
            try:
                return WhisperModel(model_name, device="cpu", compute_type="int8")
            except Exception as cpu_error:
                raise ModelLoadError(
                    f"No se pudo cargar el modelo Whisper en CUDA ni CPU: {cpu_error}"
                ) from cpu_error
        raise ModelLoadError(f"No se pudo cargar el modelo Whisper: {error}") from error


class LocalWhisperService:
    def __init__(
        self,
        model_name: Optional[str] = None,
        device: Optional[str] = None,
        compute_type: Optional[str] = None,
        language: Optional[str] = None,
    ) -> None:
        self.model_name = model_name or _configured_value(
            "PERSONAL_AI_WHISPER_MODEL", "large-v3-turbo"
        )
        self.device = resolve_device(device)
        configured_language = language
        if configured_language is None:
            configured_language = os.getenv("PERSONAL_AI_WHISPER_LANGUAGE")
        if configured_language:
            configured_language = configured_language.strip().lower()
        if configured_language not in {None, "", "es", "en"}:
            raise TranscriptionError(
                f"Idioma Whisper no válido: {configured_language}"
            )
        self.language = configured_language or None

        if compute_type:
            self.compute_type = compute_type
        elif self.device == "cuda":
            self.compute_type = "float16"
        else:
            self.compute_type = "int8"

        self._model: Optional[WhisperModel] = None

    def initialize(self) -> WhisperModel:
        if self._model is None:
            self._model = load_model(
                self.model_name, self.device, self.compute_type
            )
            logger.info(
                "Modelo Whisper listo: %s (%s)",
                self.model_name,
                self.device,
            )
        return self._model

    def transcribe(self, audio_path: str) -> Dict[str, Any]:
        path = Path(audio_path)
        if not path.exists():
            raise TranscriptionError(f"El archivo de audio no existe: {audio_path}")
        if not path.is_file():
            raise TranscriptionError(f"La ruta no corresponde a un archivo: {audio_path}")
        if path.stat().st_size == 0:
            raise TranscriptionError("El archivo de audio está vacío")

        model = self.initialize()
        try:
            segments, info = model.transcribe(
                str(path),
                language=self.language,
                task="transcribe",
                beam_size=1,
                condition_on_previous_text=False,
                vad_filter=False,
                no_speech_threshold=0.60,
                log_prob_threshold=-1.0,
                compression_ratio_threshold=2.4,
            )
            segment_list = self._serialize_segments(segments)
            text = " ".join(
                segment["text"].strip()
                for segment in segment_list
                if segment["text"].strip()
            ).strip()
        except Exception as error:
            if self.device == "cuda":
                logger.warning(
                    "Falló la ejecución en CUDA; reintentando en CPU: %s",
                    error,
                )
                try:
                    self.device = "cpu"
                    self.compute_type = "int8"
                    self._model = load_model(
                        self.model_name, "cpu", "int8"
                    )
                    segments, info = self._model.transcribe(
                        str(path),
                        language=self.language,
                        task="transcribe",
                        beam_size=1,
                        condition_on_previous_text=False,
                        vad_filter=False,
                        no_speech_threshold=0.60,
                        log_prob_threshold=-1.0,
                        compression_ratio_threshold=2.4,
                    )
                    segment_list = self._serialize_segments(segments)
                    text = " ".join(
                        segment["text"].strip()
                        for segment in segment_list
                        if segment["text"].strip()
                    ).strip()
                except Exception as cpu_error:
                    raise TranscriptionError(
                        "No se pudo transcribir el archivo de audio "
                        f"en CUDA ni CPU: {cpu_error}"
                    ) from cpu_error
            else:
                raise TranscriptionError(
                    f"No se pudo transcribir el archivo de audio: {error}"
                ) from error

        if not text:
            logger.info("La transcripción no encontró texto audible")

        return {
            "text": remove_repeated_transcription_phrases(
                unicodedata.normalize("NFC", " ".join(text.split()))
            ),
            "language": getattr(info, "language", self.language or ""),
            "language_probability": float(
                getattr(info, "language_probability", 0.0) or 0.0
            ),
            "segments": segment_list,
        }

    @staticmethod
    def _serialize_segments(segments: Iterable[Any]) -> list[Dict[str, Any]]:
        result = []
        for segment in segments:
            if is_low_evidence_segment(segment):
                continue
            segment_text = unicodedata.normalize(
                "NFC", str(getattr(segment, "text", "") or "").strip()
            )
            segment_text = remove_repeated_transcription_phrases(segment_text)
            if not segment_text:
                continue
            result.append(
                {
                    "start": float(getattr(segment, "start", 0.0) or 0.0),
                    "end": float(getattr(segment, "end", 0.0) or 0.0),
                    "text": " ".join(segment_text.split()),
                }
            )
        return result
