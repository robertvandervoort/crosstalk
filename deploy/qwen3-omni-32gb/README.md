# Qwen3-Omni on one 32 GB GPU

One reply at a time, with 16384 tokens of context. How to start it, use weights you already have and
connect Crosstalk is in [`deploy/qwen3-omni`](../qwen3-omni/README.md). Close everything else that uses
the GPU first: this fills the card almost completely.

**The 16384 tokens have not been tried on a 32 GB card yet.** With 8192 tokens this setup runs on an
RTX 5090. To fit twice as much in the same room, the cache (the model's memory of the chat) is now kept
in 8 bits instead of 16. The weights are the same. Answers or speech may get slightly worse.

After a change, or to apply a new version of this folder:

```bash
docker compose up -d --force-recreate
docker compose logs -f
```

If it starts but the speech sounds worse, keep the voice part in 16 bits: in `deploy.yaml`, under
`stage_id: 1`, remove the `kv_cache_dtype` line and set `kv_cache_memory_bytes` to `352321536` (336 MiB).
That takes 160 MiB more of the card.

If it does not start, go back to 8192 tokens. In `deploy.yaml`, for both stage 0 and stage 1, set
`max_model_len` to `8192` and remove the `kv_cache_dtype` line. Under stage 0 also remove the
`kv_cache_memory_bytes` line. Under stage 1 set it to `268435456`. Then run the two commands above.
