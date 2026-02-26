#!/usr/bin/env bash
set -euo pipefail

# Crosstalk helper: run Docker Desktop MCP Gateway in "streaming" mode
# so the Crosstalk app (often running in Docker) can reach it at:
#   http://host.docker.internal:8080/mcp
#
# Security note:
# - Do NOT hardcode your token in this repo.
# - Export MCP_GATEWAY_AUTH_TOKEN in your shell before running this script.
#
# Example:
#   export MCP_GATEWAY_AUTH_TOKEN="REPLACE_ME_WITH_A_RANDOM_TOKEN"
#   ./docker-mcp-gateway.sh start

SESSION_NAME="${MCP_GATEWAY_SESSION_NAME:-crosstalk-mcp-gateway}"
PORT="${MCP_GATEWAY_PORT:-8080}"
TRANSPORT="${MCP_GATEWAY_TRANSPORT:-streaming}" # streaming | sse | stdio

# Built command (array) used by tmux/screen/foreground runs.
GATEWAY_CMD=()

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

ensure_docker_ready() {
  require_cmd docker
  if ! docker info >/dev/null 2>&1; then
    echo "Docker does not appear to be running. Start Docker Desktop and try again." >&2
    exit 1
  fi
  if ! docker mcp --help >/dev/null 2>&1; then
    echo "Docker MCP Toolkit CLI not found." >&2
    echo "Make sure you're on Docker Desktop 4.62+ with MCP Toolkit enabled." >&2
    exit 1
  fi
}

require_auth_token_if_needed() {
  case "${TRANSPORT}" in
    stdio)
      return 0
      ;;
    sse|streaming|http|streamable|streamable-http)
      if [[ -z "${MCP_GATEWAY_AUTH_TOKEN:-}" ]]; then
        echo "MCP_GATEWAY_AUTH_TOKEN is required for --transport ${TRANSPORT}." >&2
        echo "Set it in your shell, e.g.:" >&2
        echo "  export MCP_GATEWAY_AUTH_TOKEN=\"REPLACE_ME_WITH_A_RANDOM_TOKEN\"" >&2
        exit 1
      fi
      return 0
      ;;
    *)
      echo "Unsupported transport: ${TRANSPORT}" >&2
      echo "Expected one of: streaming, sse, stdio" >&2
      exit 1
      ;;
  esac
}

build_gateway_cmd() {
  # Bash 3.2 compatible (macOS default).
  GATEWAY_CMD=(docker mcp gateway run --transport "${TRANSPORT}")
  if [[ "${TRANSPORT}" != "stdio" ]]; then
    GATEWAY_CMD+=(--port "${PORT}")
  fi
}

print_next_steps() {
  echo ""
  echo "Gateway should be available at:"
  echo "  http://localhost:${PORT}/mcp"
  echo "Health check:"
  echo "  http://localhost:${PORT}/health"
  echo ""
  echo "If Crosstalk is running in Docker, use:"
  echo "  http://host.docker.internal:${PORT}/mcp"
  echo ""
  echo "Note:"
  echo "  - /mcp requires an Authorization header (a browser will usually show 401)."
  echo "  - host.docker.internal is meant for containers; it may not resolve in your browser."
  echo ""
  echo "Crosstalk Settings → MCP Servers:"
  echo "  - Transport: HTTP(S)"
  echo "  - Base URL: http://host.docker.internal:${PORT}/mcp"
  echo "  - Auth: Bearer token"
  echo "  - Token: (same as MCP_GATEWAY_AUTH_TOKEN)"
  echo ""
}

start_with_tmux() {
  if tmux has-session -t "${SESSION_NAME}" >/dev/null 2>&1; then
    echo "tmux session already running: ${SESSION_NAME}"
    echo "Attach with: ./docker-mcp-gateway.sh attach"
    return 0
  fi

  echo "Starting MCP Gateway in tmux session: ${SESSION_NAME}"
  build_gateway_cmd
  tmux new-session -d -s "${SESSION_NAME}" "${GATEWAY_CMD[@]}"

  echo "Started. Attach with: ./docker-mcp-gateway.sh attach"
  echo "Detach from tmux with: Ctrl-b d"
  print_next_steps
}

start_with_screen() {
  # screen usually exists on macOS
  if screen -ls 2>/dev/null | grep -qE "[[:space:]]*[0-9]+\\.${SESSION_NAME}[[:space:]]"; then
    echo "screen session already running: ${SESSION_NAME}"
    echo "Attach with: ./docker-mcp-gateway.sh attach"
    return 0
  fi

  echo "Starting MCP Gateway in screen session: ${SESSION_NAME}"
  build_gateway_cmd
  screen -S "${SESSION_NAME}" -dm "${GATEWAY_CMD[@]}"

  echo "Started. Attach with: ./docker-mcp-gateway.sh attach"
  echo "Detach from screen with: Ctrl-a d"
  print_next_steps
}

cmd_start() {
  ensure_docker_ready
  require_auth_token_if_needed

  if command -v tmux >/dev/null 2>&1; then
    start_with_tmux
    return 0
  fi
  if command -v screen >/dev/null 2>&1; then
    start_with_screen
    return 0
  fi

  echo "Neither tmux nor screen is installed." >&2
  echo "Install tmux (recommended): brew install tmux" >&2
  echo "Or install screen (usually built-in on macOS)." >&2
  echo "" >&2
  echo "Fallback: run in the foreground with:" >&2
  echo "  ./docker-mcp-gateway.sh run" >&2
  exit 1
}

cmd_run_foreground() {
  ensure_docker_ready
  require_auth_token_if_needed

  echo "Running MCP Gateway in the foreground..."
  print_next_steps

  build_gateway_cmd
  exec "${GATEWAY_CMD[@]}"
}

cmd_attach() {
  if command -v tmux >/dev/null 2>&1 && tmux has-session -t "${SESSION_NAME}" >/dev/null 2>&1; then
    exec tmux attach -t "${SESSION_NAME}"
  fi
  if command -v screen >/dev/null 2>&1; then
    exec screen -r "${SESSION_NAME}"
  fi
  echo "No tmux/screen session found to attach: ${SESSION_NAME}" >&2
  exit 1
}

cmd_stop() {
  if command -v tmux >/dev/null 2>&1 && tmux has-session -t "${SESSION_NAME}" >/dev/null 2>&1; then
    tmux kill-session -t "${SESSION_NAME}"
    echo "Stopped tmux session: ${SESSION_NAME}"
    return 0
  fi
  if command -v screen >/dev/null 2>&1; then
    # If it doesn't exist, this will return non-zero; that's fine.
    screen -S "${SESSION_NAME}" -X quit >/dev/null 2>&1 || true
    echo "Stopped screen session (if it existed): ${SESSION_NAME}"
    return 0
  fi
  echo "Nothing to stop (tmux/screen not available)." >&2
  exit 1
}

cmd_status() {
  local found=0
  if command -v tmux >/dev/null 2>&1 && tmux has-session -t "${SESSION_NAME}" >/dev/null 2>&1; then
    echo "tmux session running: ${SESSION_NAME}"
    found=1
  fi
  if command -v screen >/dev/null 2>&1 && screen -ls 2>/dev/null | grep -qE "[[:space:]]*[0-9]+\\.${SESSION_NAME}[[:space:]]"; then
    echo "screen session running: ${SESSION_NAME}"
    found=1
  fi
  if [[ "${found}" -eq 0 ]]; then
    echo "Not running: ${SESSION_NAME}"
    exit 1
  fi
}

usage() {
  cat <<EOF
Usage:
  ./docker-mcp-gateway.sh start     Start gateway in tmux/screen (detached)
  ./docker-mcp-gateway.sh attach    Attach to the running session
  ./docker-mcp-gateway.sh stop      Stop the running session
  ./docker-mcp-gateway.sh status    Show whether session is running
  ./docker-mcp-gateway.sh run       Run in the foreground (blocks terminal)

Environment variables:
  MCP_GATEWAY_AUTH_TOKEN        (required for streaming/sse) Bearer token
  MCP_GATEWAY_PORT              Default: 8080
  MCP_GATEWAY_SESSION_NAME      Default: crosstalk-mcp-gateway
  MCP_GATEWAY_TRANSPORT         Default: streaming

EOF
}

main() {
  case "${1:-}" in
    start)  cmd_start ;;
    attach) cmd_attach ;;
    stop)   cmd_stop ;;
    status) cmd_status ;;
    run)    cmd_run_foreground ;;
    -h|--help|help|"") usage ;;
    *)
      echo "Unknown command: ${1}" >&2
      usage
      exit 2
      ;;
  esac
}

main "$@"

