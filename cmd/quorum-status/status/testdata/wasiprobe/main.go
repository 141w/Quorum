package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
)

type request struct {
	ID     any             `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

func reply(id any, result any, errMsg string) {
	msg := map[string]any{"jsonrpc": "2.0", "id": id}
	if errMsg != "" {
		msg["error"] = map[string]any{"code": -32000, "message": errMsg}
	} else {
		msg["result"] = result
	}
	raw, _ := json.Marshal(msg)
	fmt.Fprintln(os.Stdout, string(raw))
	os.Stdout.Sync()
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		var req request
		if json.Unmarshal(scanner.Bytes(), &req) != nil {
			continue
		}
		switch req.Method {
		case "initialize":
			reply(req.ID, map[string]any{"protocol": 1, "runtime": "wasi-agent", "capabilities": []string{"status"}}, "")
		case "status":
			reply(req.ID, map[string]any{"state": "busy", "since": "2026-12-06T05:00:00Z"}, "")
		case "shutdown":
			reply(req.ID, map[string]any{}, "")
			return
		}
	}
}
