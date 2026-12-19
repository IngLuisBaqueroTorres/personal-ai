import base64
import argparse
import json
import struct
import subprocess
import sys
import wave
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / ".venv" / "Scripts" / "python.exe"
WORKER = ROOT / "services" / "python" / "whisper_worker.py"
DEFAULT_AUDIO = ROOT / "tests" / "cuda_inference_es.wav"


def read_json_line(stream):
    line = stream.readline()
    if not line:
        raise RuntimeError("El worker cerró stdout sin responder")
    return json.loads(line)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio", nargs="?", default=str(DEFAULT_AUDIO))
    args = parser.parse_args()
    audio = Path(args.audio)

    if not PYTHON.is_file():
        raise RuntimeError(f"No existe el entorno localizado: {PYTHON}")
    if not audio.is_file():
        raise RuntimeError(f"No existe el audio de validación: {audio}")

    process = subprocess.Popen(
        [
            str(PYTHON),
            "-u",
            str(WORKER),
            "--model",
            "large-v3-turbo",
            "--device",
            "cuda",
            "--language",
            "es",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )

    print(f"worker_pid={process.pid}")
    ready = read_json_line(process.stdout)
    print(json.dumps(ready, ensure_ascii=False))
    if ready.get("type") != "ready":
        raise RuntimeError(f"El worker no quedó listo: {ready}")

    with wave.open(str(audio), "rb") as source:
        channels = source.getnchannels()
        sample_rate = source.getframerate()
        frame_count = source.getnframes()
        pcm16 = source.readframes(frame_count)
        print(
            json.dumps(
                {
                    "audio_channels": channels,
                    "audio_sample_rate": sample_rate,
                    "audio_frames": frame_count,
                }
            )
        )

    if channels != 1:
        raise RuntimeError("El audio de prueba debe ser mono")
    pcm16_values = struct.unpack(f"<{len(pcm16) // 2}h", pcm16)
    if sample_rate != 16000:
        ratio = sample_rate / 16000.0
        pcm32_values = [
            pcm16_values[min(len(pcm16_values) - 1, int(index * ratio))] / 32768.0
            for index in range(int(len(pcm16_values) / ratio))
        ]
    else:
        pcm32_values = [value / 32768.0 for value in pcm16_values]
    pcm32 = struct.pack(f"<{len(pcm32_values)}f", *pcm32_values)
    request = {
        "chunkId": "cuda-validation",
        "chunkStart": 0.0,
        "sessionId": "cuda-validation",
        "sampleRate": 16000,
        "channels": 1,
        "sampleType": "Float32",
        "pcmBase64": base64.b64encode(pcm32).decode("ascii"),
    }
    process.stdin.write(json.dumps(request) + "\n")
    process.stdin.flush()

    status = read_json_line(process.stdout)
    print(json.dumps(status, ensure_ascii=True))
    result = read_json_line(process.stdout)
    print(json.dumps(result, ensure_ascii=True))
    print(f"worker_alive={process.poll() is None}")

    process.stdin.write(json.dumps({"command": "stop"}) + "\n")
    process.stdin.flush()
    process.wait(timeout=30)
    print(f"worker_exit={process.returncode}")
    stderr = process.stderr.read()
    if stderr:
        print(stderr, file=sys.stderr)
    return 0 if result.get("type") == "result" else 1


if __name__ == "__main__":
    raise SystemExit(main())
