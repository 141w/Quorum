package main

// Quorum WASI status plugin demo: no host FS / network / process access,
// only stdio JSON-RPC. Build:
//   GOOS=wasip1 GOARCH=wasm go build -o adapter.wasm main.go

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
)

func reply(id any, result any) {
	raw, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
	fmt.Fprintln(os.Stdout, string(raw))
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		var req map[string]any
		if json.Unmarshal(scanner.Bytes(), &req) != nil {
			continue
		}
		method, _ := req["method"].(string)
		id := req["id"]
		switch method {
		case "initialize":
			reply(id, map[string]any{"protocol": 1, "runtime": "wasi-demo", "capabilities": []string{"status"}})
		case "status":
			reply(id, nil)
		case "shutdown":
			reply(id, map[string]any{})
			return
		}
	}
}
