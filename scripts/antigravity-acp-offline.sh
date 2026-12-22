#!/bin/sh
# Linux dev acceptance: exercise only initialize and session/new. No account is
# mounted; no network namespace is shared. Never use this to run a model turn.
set -eu
agy=$(command -v agy) || { echo "agy is not installed" >&2; exit 1; }
test -f "$agy" && test -x "$agy"
timeout 12 bwrap --unshare-all --die-with-parent \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --proc /proc --dev /dev --tmpfs /tmp --dir /home --dir /home/test \
  --dir /opt --ro-bind "$agy" /opt/agy --dir /tmp/work --chdir /tmp/work \
  --clearenv --setenv HOME /home/test --setenv PATH /usr/bin:/bin /usr/bin/python3 - <<'PYTHON'
import json
import pathlib
import subprocess

work = pathlib.Path("/tmp/work")
agents = work / ".agents/agents"
agents.mkdir(parents=True)
(agents / "yapexam-role.md").write_text(
    '---\nname: yapexam-role\ndescription: Synthetic fixture\nmainAgent: true\nsubagent: false\n'
    'excludeDefaultComponents: true\ntools: []\ncommandExecutionPolicy: "off"\n---\nSynthetic role.\n'
)
with subprocess.Popen(
    ["/opt/agy", "acp", "--stdio", "--agent", "yapexam-role", "--sandbox", "--include-default-customizations=false", "--disable-telemetry"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
) as cli:
    def request(i, method, params):
        cli.stdin.write(json.dumps(dict(jsonrpc="2.0", id=i, method=method, params=params)) + "\n")
        cli.stdin.flush()
        while line := cli.stdout.readline():
            reply = json.loads(line)
            if reply.get("id") == i:
                return reply
        raise RuntimeError("CLI ended before replying")

    try:
        ready = request(1, "initialize", dict(protocolVersion=1, clientCapabilities={}))["result"]
        assert ready["protocolVersion"] == 1 and ready["agentInfo"]["name"] == "Antigravity ACP Server"
        assert request(2, "session/new", dict(cwd=str(work), mcpServers=[]))["error"]["code"] == -32000
    finally:
        cli.stdin.close()
        cli.terminate()
print("PASS: genuine ACP v1 initialize; account-free session/new rejected; no prompt sent.")
PYTHON
