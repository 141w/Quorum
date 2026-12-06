# WASI Demo

Quorum WASI isolated plugin demo.

```bash
GOOS=wasip1 GOARCH=wasm go build -o adapter.wasm main.go
agent-hub plugin add .
```

WASI modules run inside the Go status service via wazero. Defaults:

- no host filesystem preopens
- no network
- no child processes
- stdio JSON-RPC only

For reading local session files, prefer a Tier 1 probe or a signed binary.
