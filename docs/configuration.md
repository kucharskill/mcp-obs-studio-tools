# Advanced configuration

For connection settings and first use, see the [README](../README.md). These optional settings control startup responsiveness, idle time and local diagnostics.

| Variable | Default / purpose |
| --- | --- |
| `OBS_WORKER_IDLE_MS` | `1800000`, retention after a completed tool call |
| `OBS_WORKER_DISCOVERY_IDLE_MS` | `60000`, retention after backend discovery |
| `OBS_DISCOVERY_CACHE_MS` | `600000`, shared discovery cache lifetime; `0` disables it |
| `OBS_DISCOVERY_CACHE_DIR` | System temporary directory under `obs-mcp/discovery` |
| `OBS_DISCOVERY_CACHE_EXCLUDE_ENV` | Comma-separated additional environment names excluded from the cache key. `CODEX_TOOL_CALL_ID`, `PATH`, and names starting with `INIT_` or `NPM_` are always excluded, case-insensitively |
| `OBS_MCP_REQUEST_TIMEOUT_MS` | `180000`, MCP response deadline |
| `OBS_MCP_RUNNER` | `auto`, `local` or `latest` |

## Idle time and updates

After discovery, an idle worker remains available for 1 minute by default. After a tool finishes, it remains available for 30 minutes. Active work can finish before the worker exits. Cached discovery and legacy ping allow an idle worker to expire. The next operation starts a worker again.

Discovery is cached for 10 minutes by default. Set `OBS_DISCOVERY_CACHE_MS=0` to refresh discovery on every request. Configured exclusions affect cache reuse; the backend still receives the full environment.

An npx setup picks up the published latest version when it next starts a worker. Restart the MCP connection to update the wrapper itself. Local installations use their installed version. OBS continues running independently.

## Local files and diagnostics

The discovery directory defaults to `obs-mcp/discovery` inside the operating system temporary directory. Override it with `OBS_DISCOVERY_CACHE_DIR`. At each wrapper startup, `env-startup.jsonl` receives one record with PID, startup time and the original environment. It can contain credentials; keep it local.

Lifecycle messages go to stderr. Set `OBS_MCP_DIAGNOSTICS=0` in the launching environment to disable those messages. The separate startup environment file is still written.
