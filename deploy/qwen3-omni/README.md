# Run Qwen3-Omni, the model with voices

Qwen3-Omni listens, answers and speaks. These Docker Compose setups start it for Crosstalk. They use
the same 4-bit weights (about 28 GB); only the thinking part is 4-bit, the voice parts are full quality.

| Folder | GPU | What you get |
| --- | --- | --- |
| [`deploy/qwen3-omni`](.) | one NVIDIA GPU with 48 GB or more | up to 4 replies at a time, 32768 tokens of context, pictures |
| [`deploy/qwen3-omni-32gb`](../qwen3-omni-32gb) | one NVIDIA GPU with 32 GB | 1 reply at a time, 16384 tokens of context, no pictures |

**How far these are tested:** the full-size settings run on an NVIDIA Jetson Thor with 128 GB of shared
memory, where they use about 50 GB. The memory shares here are worked out from that and have not been
run on a 48 GB card. The 32 GB setup runs on an RTX 5090 with 8192 tokens of context and fills it
almost completely, so close everything else that uses the GPU first. Its 16384 tokens are new and not tried
on such a card yet, see its README.

You need Docker with NVIDIA GPU support (on Windows: Docker Desktop with WSL 2) and about 70 GB of disk.

## Start it

```bash
cd deploy/qwen3-omni        # or deploy/qwen3-omni-32gb
docker compose up -d
docker compose logs -f
```

The first start downloads the weights. After that a start takes several minutes. It is ready when the
log says "Application startup complete".

## Use weights you already have

Put a file named `.env` in the setup's folder, with the full path of the folder that holds `config.json`
and the `.safetensors` files:

```
QWEN3_OMNI_WEIGHTS=D:/models/Qwen3-Omni-30B-A3B-Instruct-NVFP4-W4A16-max
```

On Windows, write the path with forward slashes, as above. Nothing is downloaded then, and your folder
is not changed. It has to be a copy of
[these weights](https://huggingface.co/YihongJin/Qwen3-Omni-30B-A3B-Instruct-NVFP4-W4A16-max/tree/1a0e6bd172900fe14850f756d065b3faf8170cb6).

## Connect Crosstalk

1. Settings > Endpoints: type vLLM, base URL `http://host.docker.internal:8091` (or
   `http://localhost:8091` when Crosstalk does not run in Docker).
2. Settings > Agents: pick that endpoint and the model `qwen3-omni`, leave the context window and the
   response limit empty, and choose a voice. Crosstalk asks the server how much context it has.

No tool-call options are needed on the server: Crosstalk reads the model's tool requests itself.

The server has no password, so only this computer can reach it. On Linux, with Crosstalk in Docker,
containers need one more line in that `.env` file: `QWEN3_OMNI_BIND=172.17.0.1` (the usual address of
Docker's own network).
