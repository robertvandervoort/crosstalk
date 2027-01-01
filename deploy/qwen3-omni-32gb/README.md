# Qwen3-Omni with speech on one 32 GB GPU

**Not yet tried on a 32 GB card.** The weights alone take about 26 GiB, and three processes share the
card. This setup trims everything else: one reply at a time, 8192 tokens of context, no pictures.
Close everything else that uses the GPU first. If it runs out of memory, use a model server on a
bigger machine and point Crosstalk at that.

Needs Docker with NVIDIA GPU support (on Windows: Docker Desktop with WSL 2) and about 60 GB of disk.

```bash
cd deploy/qwen3-omni-32gb
docker compose up -d
docker compose logs -f
```

The first start downloads 26 GB. It is ready when the log says "Application startup complete".
Then, in Crosstalk:

1. Settings > Endpoints: type vLLM, base URL `http://host.docker.internal:8091` (or
   `http://localhost:8091` when Crosstalk does not run in Docker).
2. Settings > Agents: pick that endpoint and the model `qwen3-omni`, set the context window to 8192,
   and choose a voice.

No tool-call options are needed on the server: Crosstalk reads the model's tool requests itself.
