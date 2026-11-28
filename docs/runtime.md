# Runtime reference

Advanced settings for discovery, diagnostics and worker lifetime. Basic connection setup is in the [README](../README.md).

## Advanced configuration

| Variable | Default / purpose |
| --- | --- |
| `OBS_WORKER_IDLE_MS` | `1800000`, retention after a completed tool call |
| `OBS_WORKER_DISCOVERY_IDLE_MS` | `60000`, retention after backend discovery |
| `OBS_DISCOVERY_CACHE_MS` | `600000`, shared discovery cache lifetime; `0` disables it |
| `OBS_DISCOVERY_CACHE_DIR` | System temporary directory under `obs-mcp/discovery` |
| `OBS_DISCOVERY_CACHE_EXCLUDE_ENV` | Comma-separated additional environment names excluded from the cache key. `CODEX_TOOL_CALL_ID`, `PATH`, and names starting with `INIT_` or `NPM_` are always excluded, case-insensitively |
| `OBS_MCP_REQUEST_TIMEOUT_MS` | `180000`, MCP response deadline |
| `OBS_MCP_RUNNER` | `auto`, `local` or `latest` |

## Worker lifecycle

The wrapper serves discovery from a shared file cache in the user's temporary directory, including initialization in another wrapper and discovery after worker expiry. Cache hits preserve the original expiry and leave the worker lifecycle untouched. The cache key hashes the target command, arguments, working directory and sorted environment, with case-insensitive environment names on Windows. Exclusions affect only the key; the full environment reaches the worker. Files contain tool metadata and hashed context fingerprints, with atomic writes and a default lifetime of 10 minutes. Cache age, changes to the selected env file or local source files, tool-list notifications and detected backend identity changes trigger a metadata refresh. Ordinary tool results are executed live.

Legacy MCP ping receives a local response from the wrapper's SDK handler. Modern MCP uses its negotiated protocol without adding the removed ping RPC. Initialization and discovery negotiate capabilities through the SDK; cached records contain tool definitions and server identity, independent of client sessions.

Discovery retains the complete final tools/list result, including metadata and extension fields. Local cache expiry is determined by `OBS_DISCOVERY_CACHE_MS`, independently of backend cache hints such as `ttlMs: 0`; backend hints stay intact. Session-bound, progress and interactive responses bypass the cache as complete responses. MCP response IDs and protocol encoding belong to the current SDK connection.

At startup, each MCP wrapper appends one `{pid, startedAt, env}` record containing its original process environment to `env-startup.jsonl` beside the cache. This local diagnostic file can contain credentials and uses owner-only permissions where supported. Snapshot failures leave MCP operation unaffected.

The worker owns one active-request counter, one expiry deadline and one idle timer. Backend discovery retains it for 1 minute; completed tool calls retain it for 30 minutes. Each completion extends the deadline using the greater of its current value and the new retention window, so discovery preserves any longer tool-call deadline. Active requests suspend expiry until their application work settles, including cancellation cleanup. The worker exits itself at the deadline, and the next backend operation starts another. OBS continues running independently.

MCP response deadlines limit client waiting separately from worker activity. Lifecycle diagnostics on stderr report methods, cache hits/misses, activity, expiry and close reasons. Set `OBS_MCP_DIAGNOSTICS=0` in the launching environment to disable diagnostics.

An npx wrapper starts workers through `npx ...@latest`, resolving updates at each worker startup. Direct Node.js or installed-binary launches use the same local installation. The wrapper passes through the selected env-file path. Updating the wrapper itself takes effect when its MCP connection restarts.

