"""Gets the model ready. Runs in the container at every start, for both Qwen3-Omni setups.

The weights come from /weights. Unless that is the user's own folder, they are downloaded first.
Nothing in the user's own folder is changed.
"""

import json
import os
import shutil
import sys

import vllm_omni
import yaml

WEIGHTS = "/weights"
MODEL = "/tmp/model"


def missing_files():
    """Names of the files that are not there yet."""
    index = f"{WEIGHTS}/model.safetensors.index.json"
    needed = {"config.json", "hf_quant_config.json", "tokenizer.json", "tokenizer_config.json"}
    needed |= {"chat_template.json", "preprocessor_config.json", "generation_config.json"}
    needed.add(os.path.basename(index))
    if os.path.exists(index):
        with open(index) as f:
            needed |= set(json.load(f)["weight_map"].values())
    return sorted(name for name in needed if not os.path.exists(f"{WEIGHTS}/{name}"))


if os.environ.get("OWN_WEIGHTS"):
    missing = missing_files()
    if missing:
        sys.exit(
            "The folder in QWEN3_OMNI_WEIGHTS does not hold the whole model. Missing: "
            + ", ".join(missing)
        )
    print("Using the weights in your own folder.", flush=True)
else:
    from huggingface_hub import snapshot_download

    print("Checking the weights. The first start downloads about 28 GB.", flush=True)
    snapshot_download(
        "YihongJin/Qwen3-Omni-30B-A3B-Instruct-NVFP4-W4A16-max",
        revision="1a0e6bd172900fe14850f756d065b3faf8170cb6",
        local_dir=WEIGHTS,
    )

# Links to the weights, next to a corrected config.json.
shutil.rmtree(MODEL, ignore_errors=True)
os.makedirs(MODEL)
for name in os.listdir(WEIGHTS):
    if name != "config.json" and os.path.isfile(f"{WEIGHTS}/{name}"):
        os.symlink(f"{WEIGHTS}/{name}", f"{MODEL}/{name}")

# The published config.json leaves the MoE routers out of its ignore list, and then loading fails.
# The complete list is in hf_quant_config.json.
with open(f"{WEIGHTS}/hf_quant_config.json") as f:
    ignore = json.load(f)["quantization"]["exclude_modules"]
with open(f"{WEIGHTS}/config.json") as f:
    config = json.load(f)
config["quantization_config"]["ignore"] = ignore
with open(f"{MODEL}/config.json", "w") as f:
    json.dump(config, f, indent=2)

# base_config has to be a full path.
with open("/deploy.yaml") as f:
    deploy = yaml.safe_load(f)
deploy["base_config"] = os.path.join(
    os.path.dirname(vllm_omni.__file__), "deploy", deploy["base_config"]
)
with open("/tmp/deploy.yaml", "w") as f:
    yaml.safe_dump(deploy, f, sort_keys=False)
