import sys, json
for line in sys.stdin:
    try:
        m = json.loads(line)
    except Exception:
        continue
    method = m.get("method")
    if method == "initialize":
        print(json.dumps({"jsonrpc":"2.0","id":m["id"],"result":{"protocol":1,"runtime":"my-agent","capabilities":["status"]}}), flush=True)
    elif method == "status":
        print(json.dumps({"jsonrpc":"2.0","id":m["id"],"result":{"state":"busy","since":"2026-12-06T05:00:00Z"}}), flush=True)
    elif method == "shutdown":
        sys.exit(0)
