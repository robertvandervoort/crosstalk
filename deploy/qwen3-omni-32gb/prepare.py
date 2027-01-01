"""Downloads the model and gets it ready. Runs in the container at every start."""

import json
import os

import vllm_omni
import yaml
from huggingface_hub import snapshot_download

FOLDER = os.environ.get("MODEL_FOLDER", "/models/qwen3-omni")

snapshot_download(
    "YihongJin/Qwen3-Omni-30B-A3B-Instruct-NVFP4-W4A16-max",
    revision="1a0e6bd172900fe14850f756d065b3faf8170cb6",
    local_dir=FOLDER,
)

# The published config.json leaves the MoE routers out of its ignore list, and then loading fails.
# The complete list is in hf_quant_config.json.
with open(f"{FOLDER}/hf_quant_config.json") as f:
    ignore = json.load(f)["quantization"]["exclude_modules"]
with open(f"{FOLDER}/config.json") as f:
    config = json.load(f)
config["quantization_config"]["ignore"] = ignore
with open(f"{FOLDER}/config.json", "w") as f:
    json.dump(config, f, indent=2)

# base_config has to be a full path.
with open("/deploy.yaml") as f:
    deploy = yaml.safe_load(f)
deploy["base_config"] = os.path.join(
    os.path.dirname(vllm_omni.__file__), "deploy", deploy["base_config"]
)
with open("/tmp/deploy.yaml", "w") as f:
    yaml.safe_dump(deploy, f, sort_keys=False)
