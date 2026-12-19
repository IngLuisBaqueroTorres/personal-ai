import argparse
import base64
import json
import logging
import math
import struct
import sys
import tempfile
import time
import unicodedata
import wave
from pathlib import Path

from whisper_service import (
    LocalWhisperService,
    TranscriptionError,
    prepare_cuda_dll_paths,
)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("personal-ai.whisper-worker")

SAMPLE_RATE = 16000
CHANNELS = 1
MIN_DURATION_SECONDS = 0.150
MAX_DURATION_SECONDS = 120.0


def validate_float32_request(request: dict) -> tuple[list[float], str]:
    sample_rate = int(request.get("sampleRate", 0))
    channels = int(request.get("channels", 0))
    sample_type = request.get("sampleType")
    if sample_rate != SAMPLE_RATE:
        raise TranscriptionError(f"sample_rate debe ser {SAMPLE_RATE}")
    if channels != CHANNELS:
        raise TranscriptionError("channels debe ser 1")
    if sample_type != "Float32":
        raise TranscriptionError("tipo de muestra debe ser Float32")

    encoded = request.get("pcmBase64")
    if not isinstance(encoded, str):
        raise TranscriptionError("pcmBase64 es requerido")
    try:
        pcm_bytes = base64.b64decode(encoded, validate=True)
    except Exception as error:
        raise TranscriptionError("pcmBase64 no contiene datos válidos") from error
    if len(pcm_bytes) % 4 != 0:
        raise TranscriptionError("los datos Float32 están incompletos")

    samples = list(
        struct.unpack(f"<{len(pcm_bytes) // 4}f", pcm_bytes)
    )
    if not samples:
        raise TranscriptionError("El fragmento de audio está vacío")
    if not all(math.isfinite(sample) for sample in samples):
        raise TranscriptionError("El audio contiene muestras no finitas")

    duration = len(samples) / SAMPLE_RATE
    if duration < MIN_DURATION_SECONDS:
        raise TranscriptionError(
            f"El segmento dura menos de {MIN_DURATION_SECONDS:.3f} segundos"
        )
    if duration > MAX_DURATION_SECONDS:
        raise TranscriptionError(
            f"El segmento excede {MAX_DURATION_SECONDS:.0f} segundos"
        )
    chunk_id = str(request.get("chunkId", "")).strip()
    if not chunk_id:
        raise TranscriptionError("chunkId es requerido")
    return samples, chunk_id


def write_float32_as_wav(samples: list[float], path: str) -> None:
    with wave.open(path, "wb") as output:
        output.setnchannels(CHANNELS)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for sample in samples:
            clipped = max(-1.0, min(1.0, sample))
            pcm = int(clipped * 32767 if clipped >= 0 else clipped * 32768)
            frames.extend(struct.pack("<h", pcm))
        output.writeframes(frames)


def normalize_text(text: str) -> str:
    text = unicodedata.normalize("NFC", " ".join(text.split()))
    words = text.split()
    if len(words) >= 12:
        normalized = [
            word.lower().strip(".,!?;:\"'()[]{}")
            for word in words
        ]
        counts = {}
        for word in normalized:
            if word:
                counts[word] = counts.get(word, 0) + 1
        if counts:
            repeated_ratio = max(counts.values()) / len(normalized)
            if repeated_ratio >= 0.35:
                return ""
    return text


def rms_is_silence(samples: list[float], threshold: float = 0.015) -> bool:
    if not samples:
        return True
    mean_square = sum(sample * sample for sample in samples) / len(samples)
    return math.sqrt(mean_square) < threshold


def merge_overlapping_text(existing: str, incoming: str) -> str:
    existing = existing.strip()
    incoming = incoming.strip()
    if not incoming:
        return existing
    if not existing:
        return incoming

    left = existing.lower().split()
    right = incoming.lower().split()
    overlap = 0
    for size in range(min(len(left), len(right), 8), 0, -1):
        if left[-size:] == right[:size]:
            overlap = size
            break
    remainder = incoming.split()[overlap:]
    if not remainder:
        return existing
    return f"{existing} {' '.join(remainder)}"


def main() -> int:
    parser = argparse.ArgumentParser(description="Persistent Personal AI Whisper worker")
    parser.add_argument("--model", default="large-v3-turbo")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--language")
    args = parser.parse_args()

    try:
        service = LocalWhisperService(
            model_name=args.model,
            device=args.device,
            language=args.language,
        )
        service.initialize()
    except Exception as error:
        print(json.dumps({"type": "error", "critical": True, "error": str(error)}),
              flush=True)
        return 1

    print(
        json.dumps(
            {
                "type": "ready",
                "model": args.model,
                "language": args.language or "auto",
                "device": service.device,
                "cudaDllPaths": prepare_cuda_dll_paths(),
            }
        ),
        flush=True,
    )

    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            if request.get("command") == "stop":
                break

            samples, chunk_id = validate_float32_request(request)
            received_ms = int(time.time() * 1000)
            sent_ms = request.get("sentMs")
            capture_ready_ms = request.get("captureReadyMs")
            inference_ms = None
            if rms_is_silence(samples):
                print(
                    json.dumps(
                        {
                            "type": "status",
                            "state": "ignored_silence",
                            "chunkId": chunk_id,
                            "channel": request.get("channel", "microphone"),
                        }
                    ),
                    flush=True,
                )
                continue
            print(
                json.dumps(
                    {
                        "type": "status",
                        "state": "processing",
                        "chunkId": chunk_id,
                        "channel": request.get("channel", "microphone"),
                        "performance": {
                            "sentMs": sent_ms,
                            "receivedMs": received_ms,
                            "processedMs": int(time.time() * 1000),
                            "queueWaitMs": (
                                max(0, received_ms - int(sent_ms))
                                if isinstance(sent_ms, (int, float))
                                else None
                            ),
                            "captureToWorkerMs": (
                                max(0, received_ms - int(capture_ready_ms))
                                if isinstance(capture_ready_ms, (int, float))
                                else None
                            ),
                            "inferenceMs": inference_ms,
                        },
                        "receivedMs": received_ms,
                        "queueWaitMs": (
                            max(0, received_ms - int(sent_ms))
                            if isinstance(sent_ms, (int, float))
                            else None
                        ),
                        "captureToWorkerMs": (
                            max(0, received_ms - int(capture_ready_ms))
                            if isinstance(capture_ready_ms, (int, float))
                            else None
                        ),
                    }
                ),
                flush=True,
            )

            with tempfile.NamedTemporaryFile(
                suffix=".wav", delete=False
            ) as temporary:
                temporary_path = temporary.name
            write_float32_as_wav(samples, temporary_path)

            try:
                inference_started = time.perf_counter()
                result = service.transcribe(temporary_path)
                inference_ms = int((time.perf_counter() - inference_started) * 1000)
            finally:
                Path(temporary_path).unlink(missing_ok=True)
            result["text"] = normalize_text(str(result.get("text", "")))
            for segment in result.get("segments", []):
                segment["text"] = normalize_text(str(segment.get("text", "")))

            print(
                json.dumps(
                    {
                        "type": "result",
                        "chunkId": chunk_id,
                        "chunkStart": request.get("chunkStart", 0.0),
                        "channel": request.get("channel", "microphone"),
                        "result": result,
                        "performance": {
                            "sentMs": sent_ms,
                            "receivedMs": received_ms,
                            "processedMs": int(time.time() * 1000),
                            "queueWaitMs": (
                                max(0, received_ms - int(sent_ms))
                                if isinstance(sent_ms, (int, float))
                                else None
                            ),
                            "captureToWorkerMs": (
                                max(0, received_ms - int(capture_ready_ms))
                                if isinstance(capture_ready_ms, (int, float))
                                else None
                            ),
                            "inferenceMs": inference_ms,
                        },
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
        except Exception as error:
            print(
                json.dumps(
                    {
                        "type": "error",
                        "chunkId": locals().get("chunk_id"),
                        "channel": locals().get("request", {}).get("channel", "microphone"),
                        "error": str(error),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
