# Qwen3-Omni on one 32 GB GPU

One reply at a time, with 16384 tokens of context. How to start it, use weights you already have and
connect Crosstalk is in [`deploy/qwen3-omni`](../qwen3-omni/README.md). Close everything else that uses
the GPU first: this fills the card almost completely.

It runs on an RTX 5090 under Windows, with text, speech, tools and a prompt of 13350 tokens. To fit this
much, the cache (the model's memory of the chat) is kept in 8 bits instead of 16. Answers or speech may be
slightly worse for it.

**If long prompts are slow** (more than a few seconds), the card is too full and Windows has moved part of
it to normal memory. Close other programs that use the GPU. `max_num_batched_tokens` in `deploy.yaml` is
small for the same reason: with 8192 instead of 1024, a prompt of 13350 tokens took 59 seconds instead of 3.

The first reply after every start takes about 12 seconds, because the model still has to warm up.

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
