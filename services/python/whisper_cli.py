import argparse
import json
import logging
import sys

from whisper_service import LocalWhisperService, TranscriptionError


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Personal AI local transcription")
    parser.add_argument("--audio", required=True, help="Path to an audio file")
    parser.add_argument("--model", help="Faster-Whisper model name")
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"])
    parser.add_argument("--compute-type")
    parser.add_argument("--language", choices=["es", "en"])
    args = parser.parse_args()

    try:
        service = LocalWhisperService(
            model_name=args.model,
            device=args.device,
            compute_type=args.compute_type,
            language=args.language,
        )
        result = service.transcribe(args.audio)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except TranscriptionError as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 1
    except Exception as error:
        print(json.dumps({"error": f"Error inesperado de Whisper: {error}"}),
              file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
