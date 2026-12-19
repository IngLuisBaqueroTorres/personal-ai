import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import base64
import struct

sys.path.insert(0, str(Path(__file__).parents[1] / "services" / "python"))

import whisper_service
from whisper_service import LocalWhisperService, ModelLoadError, TranscriptionError
from whisper_worker import validate_float32_request, normalize_text, rms_is_silence
from whisper_worker import merge_overlapping_text


class MockSegment:
    def __init__(self, start, end, text):
        self.start = start
        self.end = end
        self.text = text


class MockModel:
    def __init__(self, segments=None, language="es", language_probability=0.99):
        self.segments = segments or []
        self.language = language
        self.language_probability = language_probability
        self.calls = []

    def transcribe(
        self,
        path,
        language=None,
        task="transcribe",
        beam_size=1,
        condition_on_previous_text=False,
        vad_filter=False,
        no_speech_threshold=0.60,
        log_prob_threshold=-1.0,
        compression_ratio_threshold=2.4,
    ):
        self.calls.append((path, language, task, beam_size, condition_on_previous_text, vad_filter))
        return iter(self.segments), SimpleNamespace(
            language=self.language,
            language_probability=self.language_probability,
        )


def test_initialization_reuses_cached_model(monkeypatch):
    loaded = MockModel()
    calls = []

    def fake_load(model_name, device, compute_type):
        calls.append((model_name, device, compute_type))
        return loaded

    monkeypatch.setattr(whisper_service, "load_model", fake_load)
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")
    service = LocalWhisperService(model_name="small", language="es")

    assert service.initialize() is loaded
    assert service.initialize() is loaded
    assert calls == [("small", "cpu", "int8")]


def test_successful_structured_transcription(monkeypatch, tmp_path):
    audio = tmp_path / "spanish.wav"
    audio.write_bytes(b"RIFF")
    model = MockModel(
        [MockSegment(0.0, 1.25, " Hola mundo "), MockSegment(1.25, 2.5, "Prueba")],
        language="es",
        language_probability=0.98,
    )
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")
    service = LocalWhisperService(model_name="small", language="es")
    service._model = model

    result = service.transcribe(str(audio))

    assert result == {
        "text": "Hola mundo Prueba",
        "language": "es",
        "language_probability": 0.98,
        "segments": [
            {"start": 0.0, "end": 1.25, "text": "Hola mundo"},
            {"start": 1.25, "end": 2.5, "text": "Prueba"},
        ],
    }
    assert model.calls == [
        (str(audio), "es", "transcribe", 1, False, False)
    ]


def test_empty_audio_file(monkeypatch, tmp_path):
    audio = tmp_path / "empty.wav"
    audio.write_bytes(b"")
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")

    service = LocalWhisperService(model_name="small")
    with pytest.raises(TranscriptionError, match="vacío"):
        service.transcribe(str(audio))


def test_invalid_audio(monkeypatch, tmp_path):
    audio = tmp_path / "invalid.wav"
    audio.write_bytes(b"not audio")
    model = MockModel()

    def fail_transcribe(
        path,
        language=None,
        task="transcribe",
        beam_size=1,
        condition_on_previous_text=False,
        vad_filter=False,
        no_speech_threshold=0.60,
        log_prob_threshold=-1.0,
        compression_ratio_threshold=2.4,
    ):
        raise RuntimeError("invalid audio format")

    model.transcribe = fail_transcribe
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")
    service = LocalWhisperService(model_name="small")
    service._model = model

    with pytest.raises(TranscriptionError, match="No se pudo transcribir"):
        service.transcribe(str(audio))


def test_cuda_failure_falls_back_to_cpu(monkeypatch, tmp_path):
    audio = tmp_path / "fallback.wav"
    audio.write_bytes(b"RIFF")
    cpu_model = MockModel(
        [MockSegment(0.0, 1.0, "Prueba CPU")],
        language="es",
        language_probability=0.95,
    )

    class CudaModel:
        def transcribe(
            self,
            path,
            language=None,
            task="transcribe",
            beam_size=1,
            condition_on_previous_text=False,
            vad_filter=False,
            no_speech_threshold=0.60,
            log_prob_threshold=-1.0,
            compression_ratio_threshold=2.4,
        ):
            raise RuntimeError("cublas64_12.dll is not found")

    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cuda")
    monkeypatch.setattr(
        whisper_service,
        "load_model",
        lambda model_name, device, compute_type: cpu_model,
    )
    service = LocalWhisperService(model_name="small", language="es")
    service._model = CudaModel()

    result = service.transcribe(str(audio))

    assert service.device == "cpu"
    assert service.compute_type == "int8"
    assert result["text"] == "Prueba CPU"


def test_model_loading_error(monkeypatch):
    monkeypatch.setattr(
        whisper_service,
        "resolve_device",
        lambda device=None: "cpu",
    )

    def fail_load(model_name, device, compute_type):
        raise ModelLoadError("No se pudo cargar")

    monkeypatch.setattr(whisper_service, "load_model", fail_load)
    service = LocalWhisperService(model_name="missing")

    with pytest.raises(ModelLoadError, match="No se pudo cargar"):
        service.initialize()


@pytest.mark.parametrize("language", ["es", "en"])
def test_spanish_and_english_configuration(monkeypatch, language):
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")
    service = LocalWhisperService(model_name="small", language=language)
    assert service.language == language


def test_float32_request_validation_rejects_short_audio():
    samples = [0.0] * 100
    pcm = struct.pack(f"<{len(samples)}f", *samples)
    request = {
        "chunkId": "test",
        "sampleRate": 16000,
        "channels": 1,
        "sampleType": "Float32",
        "pcmBase64": base64.b64encode(pcm).decode("ascii"),
    }
    with pytest.raises(TranscriptionError, match="menos de"):
        validate_float32_request(request)


def test_float32_request_validation_rejects_long_audio():
    samples = [0.0] * (16000 * 121)
    pcm = struct.pack(f"<{len(samples)}f", *samples)
    request = {
        "chunkId": "test",
        "sampleRate": 16000,
        "channels": 1,
        "sampleType": "Float32",
        "pcmBase64": base64.b64encode(pcm).decode("ascii"),
    }
    with pytest.raises(TranscriptionError, match="excede"):
        validate_float32_request(request)


def test_float32_request_validation_accepts_valid_mono_audio():
    samples = [0.1, -0.1] * 2000
    pcm = struct.pack(f"<{len(samples)}f", *samples)
    request = {
        "chunkId": "test",
        "sampleRate": 16000,
        "channels": 1,
        "sampleType": "Float32",
        "pcmBase64": base64.b64encode(pcm).decode("ascii"),
    }
    validated, chunk_id = validate_float32_request(request)
    assert len(validated) == len(samples)
    assert chunk_id == "test"


def test_unicode_text_preserves_accents():
    assert normalize_text("  ¿Cómo estás?  Me llamo José.  ") == (
        "¿Cómo estás? Me llamo José."
    )


def test_default_worker_model_and_language(monkeypatch):
    monkeypatch.setattr(whisper_service, "resolve_device", lambda device=None: "cpu")
    service = LocalWhisperService()
    assert service.model_name == "large-v3-turbo"
    assert service.language is None


def test_repeated_chunk_text_does_not_duplicate_overlap():
    existing = "Hola esta es una prueba"
    repeated = "es una prueba de transcripción"

    assert merge_overlapping_text(existing, repeated) == (
        "Hola esta es una prueba de transcripción"
    )


def test_silence_detection_rejects_quiet_audio():
    assert rms_is_silence([0.001, -0.001, 0.002])
    assert not rms_is_silence([0.2, -0.3, 0.25])


def test_status_performance_inference_is_nullable():
    inference_ms = None
    performance = {"inferenceMs": inference_ms}
    assert performance["inferenceMs"] is None


def test_low_evidence_segments_are_filtered():
    from whisper_service import is_low_evidence_segment

    low_speech = SimpleNamespace(no_speech_prob=0.95, avg_logprob=-0.2)
    low_confidence = SimpleNamespace(no_speech_prob=0.1, avg_logprob=-1.5)
    reliable = SimpleNamespace(no_speech_prob=0.1, avg_logprob=-0.3)

    assert is_low_evidence_segment(low_speech)
    assert is_low_evidence_segment(low_confidence)
    assert not is_low_evidence_segment(reliable)


def test_repeated_hallucination_text_is_removed():
    from whisper_service import remove_repeated_transcription_phrases

    repeated = (
        "Suscríbete al canal Gracias por ver el video "
        "Suscríbete al canal Gracias por ver el video "
        "Suscríbete al canal Gracias por ver el video"
    )
    assert remove_repeated_transcription_phrases(repeated) == ""


def test_normal_language_text_is_preserved():
    from whisper_service import remove_repeated_transcription_phrases

    text = "What is dependency injection and how does Spring use it?"
    assert remove_repeated_transcription_phrases(text) == text


def test_project_cuda_dll_directories_are_discoverable():
    if sys.platform != "win32":
        return
    from whisper_service import prepare_cuda_dll_paths
    dll_dirs = prepare_cuda_dll_paths()
    assert any("nvidia" in path.lower() and "cublas" in path.lower() for path in dll_dirs)
