// Executed only as a generated fake agy in a disposable test directory.
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const { behavior, journal, answer } = JSON.parse(readFileSync(join(__dirname, "fixture.json")));
const record = row => appendFileSync(journal, JSON.stringify(row) + "\n");

if (process.argv[2] === "login") {
  record({ spawn: true, login: true, args: process.argv.slice(2), home: process.env.HOME, cwd: process.cwd(),
    display: process.env.DISPLAY ?? null, hasOpenerShim: process.env.PATH?.split(":")[0] !== "/usr/bin" });
  const url = "https://accounts.google.com/o/oauth2/auth?client_id=fixture&state=synthetic";
  if (behavior === "login-ok") {
    // Split URL across two writes to verify chunk-boundary safety.
    process.stdout.write("Opening your browser to sign in with Google...\n  " + url.slice(0, 35));
    setTimeout(() => {
      process.stdout.write(url.slice(35) + "\nWaiting for sign-in to complete...\n");
      setTimeout(() => process.exit(0), 60);
    }, 30);
    return;
  }
  if (behavior === "login-hang") {
    process.stdout.write("Opening your browser...\n  " + url + "\nWaiting...\n");
    setInterval(() => {}, 1000);
    return;
  }
  if (behavior === "login-keyring") {
    process.stderr.write("Error: failed to save token: secret keyring is locked\n");
    process.exit(1);
    return;
  }
  process.stderr.write("Error: login cancelled\n");
  process.exit(1);
  return;
}

record({ spawn: true, args: process.argv.slice(2), home: process.env.HOME, cwd: process.cwd(),
  ambientKey: !!process.env.GEMINI_API_KEY, prompt: readFileSync(".agents/agents/yapexam-role.md", "utf8"),
  denied: existsSync(join(process.env.HOME, ".gemini", "antigravity-cli", "settings.json")),
  unifiedSession: existsSync(join(process.env.HOME, ".gemini", "antigravity-unified-session")) });
const send = m => process.stdout.write(JSON.stringify({jsonrpc:"2.0", ...m}) + "\n");
const sid = "session-test";
const config = selected => [{ type: "select", id: "model", name: "Model", currentValue: selected,
  options: [{ value:"first", name:"First" }, { value:"second", name:"Second" }] }];
const update = (event, sessionId = sid) => send({method:"session/update", params:{sessionId, update:event}});
createInterface({input:process.stdin}).on("line", line => {
  const msg = JSON.parse(line);
  if (!msg.method) return;
  record({method:msg.method, params:msg.params});
  if (msg.method === "initialize" && behavior === "bad-version") return send({id:msg.id,result:{protocolVersion:2}});
  if (msg.method === "initialize") return send({id:msg.id,result:{protocolVersion:1,
    agentInfo:{name:"Antigravity ACP Server",version:"fixture"},agentCapabilities:{promptCapabilities:{image:behavior !== "text-only"}}}});
  if (msg.method === "session/new") {
    if (behavior === "auth") return send({id:msg.id,error:{code:-32000,message:"a sensitive string never shown"}});
    return send({id:msg.id,result:{sessionId:sid,configOptions:behavior === "no-models" ? [] : config("first")}});
  }
  if (msg.method === "session/set_config_option") return send({id:msg.id,result:{configOptions:config(behavior === "stale" ? "first" : msg.params.value)}});
  if (msg.method !== "session/prompt") return;
  if (behavior === "hang") return;
  if (behavior === "drop") return process.exit(0);
  if (behavior === "permission") send({id:"perm",method:"session/request_permission",params:{sessionId:sid,toolCall:{toolCallId:"t"},options:[]}});
  if (behavior === "switch") update({sessionUpdate:"config_option_update",configOptions:config("first")});
  if (behavior === "tool") update({sessionUpdate:"tool_call",toolCallId:"t",title:"fixture"});
  update({sessionUpdate:"agent_thought_chunk",content:{type:"text",text:"not answer"}});
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"unrelated"}},"other");
  const mid = Math.ceil(answer.length / 2);
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:answer.slice(0,mid)}});
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:answer.slice(mid)}});
  send({id:msg.id,result:{stopReason:behavior === "short" ? "max_tokens" : "end_turn"}});
});
