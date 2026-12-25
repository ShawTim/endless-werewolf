# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["mlx-lm==0.32.2"]
# ///
"""Single-model loopback server for the Apple Silicon experiments, not public hosting."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import socket
import sys
import time

MODEL = 'mlx-community/Qwen3-1.7B-4bit'
REVISION = '3b1b1768f8f8cf8351c712464f906e86c2b8269e'
HOST = '127.0.0.1'
PORT = 8081

if __name__ == '__main__':
    argparse.ArgumentParser(description=__doc__).parse_args()
    with socket.socket() as probe:
        try:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind((HOST, PORT))
        except OSError as exc:
            raise SystemExit(f'Cannot start MLX on {HOST}:{PORT}: {exc}') from exc

if sys.platform != 'darwin' or platform.machine() != 'arm64':
    raise SystemExit('model:serve requires an Apple Silicon Mac.')

os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
os.environ['HF_HUB_DISABLE_IMPLICIT_TOKEN'] = '1'
from huggingface_hub import snapshot_download
from huggingface_hub.errors import LocalEntryNotFoundError
import mlx.core as mx
from mlx_lm import server


def weights():
    def snapshot(offline):
        return snapshot_download(MODEL, revision=REVISION, token=False, local_files_only=offline,
                                 allow_patterns=['*.safetensors', '*.json', '*.txt'])
    try:
        path = Path(snapshot(True))
        # An interrupted download can leave a partial snapshot directory.
        if all((path / name).is_file() for name in ('model.safetensors', 'config.json',
                                                     'tokenizer.json', 'tokenizer_config.json',
                                                     'model.safetensors.index.json')):
            return str(path)
    except LocalEntryNotFoundError:
        pass
    print(f'Downloading {MODEL} (~984 MB) into the Hugging Face cache…', flush=True)
    return snapshot(False)


class LocalHandler(server.APIHandler):
    """Only the local harness needs access. Do not expose MLX's model/path selector."""
    def allowed(self):
        return self.headers.get('Host') == f'{HOST}:{PORT}' and not self.headers.get('Origin')

    def do_GET(self):
        if not self.allowed():
            return self.send_error(403)
        if self.path != '/health':
            return self.send_error(404)
        ready = self.response_generator.is_healthy and self.response_generator.model_provider.model is not None
        self.send_response(200 if ready else 503)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(dict(model=MODEL, revision=REVISION, ready=ready,
                                        peakMlxBytes=mx.get_peak_memory())).encode())

    def do_POST(self):
        if not self.allowed() or self.headers.get_content_type() != 'application/json':
            return self.send_error(403)
        if self.path != '/v1/chat/completions':
            return self.send_error(404)
        length = self.headers.get('Content-Length', '')
        if not length.isdigit() or len(length) > 7 or int(length) > 524288:
            return self.send_error(413)
        super().do_POST()

    def validate_model_parameters(self):
        super().validate_model_parameters()
        if self.requested_model != MODEL or self.requested_draft_model != 'default_model' or self.adapter:
            raise ValueError('Only the pinned local model is available.')
        if self.chat_template_kwargs or self.max_tokens > 1024:
            raise ValueError('No template overrides; maximum output is 1024 tokens.')
        if not all(isinstance(m, dict) and isinstance(m.get('content') or '', str)
                   for m in self.body.get('messages', [])):
            raise ValueError('Text messages only.')
        self.requested_model = 'default_model'


class LocalModel(server.ModelProvider):
    def load_default(self):
        start = time.monotonic()
        super().load_default()
        print(f'{MODEL} loaded in {time.monotonic() - start:.2f}s on {mx.default_device()}. '
              f'Listening at http://{HOST}:{PORT}/v1', flush=True)


if __name__ == '__main__':
    if not mx.metal.is_available():
        raise SystemExit('Metal is unavailable. Use a native Apple Silicon Python runtime.')
    # Limit idle allocator retention; active inference still needs separate memory.
    mx.set_cache_limit(256 * 2**20)
    # Pinned mlx-lm server API. Keep per-request settings and batching bounded.
    model_path = weights()
    with open(Path(model_path) / 'model.safetensors', 'rb') as file:
        if hashlib.file_digest(file, 'sha256').hexdigest() != '0e86d9677e519323849eac1bc272caae88567a481ff188c431f70be543d9995f':
            raise SystemExit('Cached model checksum mismatch. Check the pinned Hugging Face snapshot.')
    options = argparse.Namespace(
        model=model_path, adapter_path=None, draft_model=None, num_draft_tokens=0,
        trust_remote_code=False, pipeline=False, allowed_origins=[],
        chat_template='', use_default_chat_template=False, chat_template_args={'enable_thinking': False},
        temp=0.35, top_p=1.0, top_k=0, min_p=0.0, max_tokens=384,
        decode_concurrency=3, prompt_concurrency=1, prefill_step_size=512,
        prompt_cache_size=6, prompt_cache_bytes=768 * 2**20,
        kv_bits=None, kv_group_size=64, quantized_kv_start=0,
    )
    # mlx-lm 0.32.2 run() accepts handler_class but does not forward it.
    generator = server.ResponseGenerator(LocalModel(options), server.LRUPromptCache(options.prompt_cache_size))
    server._run_http_server(HOST, PORT, generator, handler_class=LocalHandler)
