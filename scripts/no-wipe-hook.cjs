#!/usr/bin/env node
// no-wipe: PreToolUse hook for Claude Code.
// Reads the tool call from stdin and blocks (exit 2) bulk-delete commands before they run,
// including paths that silently resolve to a drive root (empty variable, Windows 8.3 short
// name like USERNA~1, or C:\ converted to /c/ by Git Bash).
// Deleting disposable folders (node_modules, dist, .next...) by a plain relative path stays allowed.

const fs = require("fs");
const path = require("path");

// Optional flags (used by the CLI and the tests): --project <dir> and --no-log.
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? (argv[i + 1] || true) : undefined; };
const PROJECT_DIR = flag("--project") || process.env.CLAUDE_PROJECT_DIR;
const NO_LOG = argv.includes("--no-log");

// Rules: the project's no-wipe.json, then one next to this file, then the bundled default.
function loadConfig() {
  const candidates = [
    PROJECT_DIR && path.join(PROJECT_DIR, "no-wipe.json"),
    path.join(__dirname, "no-wipe.json"),
    path.join(__dirname, "..", "no-wipe.default.json"),
  ].filter(Boolean);
  for (const file of candidates) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* try next */ }
  }
  return {};
}
const CONFIG = loadConfig();
// Messages follow "lang" in the config, then --lang, then the system language.
const PT = /^pt/i.test(CONFIG.lang || flag("--lang") || Intl.DateTimeFormat().resolvedOptions().locale || "");
const t = (en, pt) => (PT ? pt : en);
// "block" entries are matched word by word: the command is split into segments at ; & | ( )
// and each segment into words, and an entry matches when its words appear in a row.
const BLOCK = (CONFIG.block || []).map((c) => ({ words: c.trim().toLowerCase().split(/\s+/), name: c }));
function commandWords(cmd) {
  return cmd.toLowerCase().split(/[;&|()\n]+/).map((seg) =>
    seg.replace(/["'`]/g, " ").trim().split(/\s+/).filter(Boolean));
}
function hasSequence(segments, words) {
  return segments.some((seg) => {
    for (let i = 0; i + words.length <= seg.length; i++) {
      if (words.every((w, k) => seg[i + k] === w)) return true;
    }
    return false;
  });
}

const SAFE_TO_DELETE = new Set((CONFIG.safeToDelete || [
  "node_modules", ".next", "dist", "build", "out", "coverage", ".turbo", ".cache", ".vite", "tmp", "temp",
]).map((p) => p.toLowerCase()));
const MESSAGE = CONFIG.message || t(
  "Do not bulk-delete files from the terminal. List the exact paths you want to delete and ask the user.",
  "Não apague arquivos em massa pelo terminal. Liste os caminhos exatos que quer apagar e peça para o usuário."
);

// Commands that delete in bulk (bash, PowerShell and cmd).
const DANGEROUS = [
  { re: /(?<![\w-])rm\s+(?:[^|;&\n]*\s)?-(?:[a-z]*r[a-z]*|-recursive)\b/i, name: t("recursive rm", "rm recursivo") },
  { re: /\b(?:rmdir|rd)\b[^|;&\n]*\s\/s\b/i, name: "rmdir /s" },
  { re: /\b(?:del|erase)\b[^|;&\n]*\s\/s\b/i, name: "del /s" },
  { re: /(?<![\w-])(?:remove-item|ri|rm|rmdir|del|erase|rd)\b[^|;&\n]*\s-r(?:ecurse|ecurs|ecur|ecu|ec|e)?\b/i, name: "Remove-Item -Recurse" },
  { re: /\|\s*(?:remove-item|ri|rm|del)\b/i, name: t("file list piped into Remove-Item", "lista de arquivos jogada no Remove-Item") },
  { re: /(?<![\w-])(?:remove-item|ri|rm|del|erase)\s[^|;&\n]*[*?]/i, name: t("delete with wildcard (*)", "apagar com coringa (*)") },
  { re: /\bfind\b[^|;&\n]*\s-delete\b/i, name: "find -delete" },
  { re: /\b(?:rimraf|del-cli|trash-cli)\b/i, name: "rimraf" },
  { re: /\b(?:rmSync|rmdirSync|fs\.rm|fs\.rmdir|rmtree|shutil\.rmtree)\b/i, name: t("delete from a script (node/python)", "apagar por script (node/python)"), script: true },
  { re: /\[(?:system\.)?io\.(?:directory|directoryinfo)\]::delete|\.delete\(\s*[^)]*\$?true\s*\)/i, name: t("delete folder via .NET ([IO.Directory]::Delete)", "apagar pasta pelo .NET ([IO.Directory]::Delete)"), script: true },
  { re: /\bgit\s+clean\b[^|;&\n]*-[a-z]*f/i, name: "git clean -f" },
  { re: /\brobocopy\b[^|;&\n]*\/(?:mir|purge)\b/i, name: t("robocopy /MIR (mirroring deletes the target)", "robocopy /MIR (espelhar apaga o destino)") },
  { re: /\b(?:format-volume|clear-disk|diskpart|cipher\s+\/w)\b/i, name: t("format or wipe a disk", "formatar ou limpar disco") },
  { re: /\bformat\s+[a-z]:/i, name: t("format a drive", "format de unidade") },
  { re: /\s-(?:enc|encodedcommand)\s+[a-z0-9+/=]{16,}|\b(?:powershell|pwsh)\b[^\n]*\s-ec?\s+[a-z0-9+/=]{16,}/i, name: t("encoded PowerShell command (can't tell what it does)", "comando PowerShell codificado (não dá pra ler o que faz)") },
];

function readInput() {
  try { return JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { return {}; }
}

// Split a command into words, respecting quotes.
function split(cmd) {
  const parts = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(cmd))) parts.push(m[1] ?? m[2] ?? m[3]);
  return parts;
}

// Exception: a single delete command, not chained, whose targets are all
// disposable folders given by a plain relative path inside the project.
function isSafeDelete(cmd) {
  if (/[;|&\n`]/.test(cmd)) return false;
  const parts = split(cmd);
  if (!parts.length) return false;
  const verb = parts[0].toLowerCase();
  if (!["rm", "rmdir", "rd", "remove-item", "ri", "del"].includes(verb)) return false;

  const takesValue = new Set(["-erroraction", "-ea"]);
  const targets = [];
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const pl = p.toLowerCase();
    if (takesValue.has(pl)) { i++; continue; }
    if (pl === "-path" || pl === "-literalpath") continue;
    if (/^-(include|exclude|filter)/.test(pl)) return false;
    if (/^-/.test(p)) continue;                                              // -rf, -Recurse, -Force
    if (/^\/[a-z]$/i.test(p) && ["rmdir", "rd", "del"].includes(verb)) continue; // /s /q
    targets.push(p);
  }
  if (!targets.length) return false;

  return targets.every((target) => {
    if (/[$%~*?]/.test(target)) return false;                  // variable, 8.3 short name, wildcard
    if (/^[a-z]:/i.test(target)) return false;                  // C:\...
    if (/^[\\/]/.test(target)) return false;                    // \ or / (root)
    if (target.split(/[\\/]+/).includes("..")) return false;    // goes up a folder
    const segs = target.split(/[\\/]+/).filter((x) => x && x !== ".");
    if (!segs.length) return false;                             // "." or "./" = the whole project
    return SAFE_TO_DELETE.has(segs[segs.length - 1].toLowerCase());
  });
}

// Split at ; & | and line breaks outside quotes. Each piece says if a pipe feeds it.
// 2>&1 and &> are redirections, not separators. A comment and a heredoc body stay in the piece where they start:
// an apostrophe in them ("don't") opens no quote.
function splitSegments(cmd, tool) {
  const segments = [];
  const heredocs = new Map(heredocBodies(cmd));
  const escape = tool === "PowerShell" ? "`" : "\\";
  let start = 0, quote = "", piped = false;
  const push = (end) => { segments.push({ start, end, text: cmd.slice(start, end), piped }); };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === escape && quote !== "'") { i++; continue; }
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === "#" && (i === 0 || /[\s;&|]/.test(cmd[i - 1]))) {
      const lineEnd = cmd.indexOf("\n", i);
      i = (lineEnd < 0 ? cmd.length : lineEnd) - 1;
      continue;
    }
    if (heredocs.has(i)) { i = heredocs.get(i) - 1; continue; }
    if (!";&|\n".includes(c) || (c === "&" && (cmd[i - 1] === ">" || cmd[i + 1] === ">"))) continue;
    push(i);
    const isPipe = c === "|" && cmd[i + 1] !== "|";
    if (cmd[i + 1] === c) i++;
    piped = isPipe;
    start = i + 1;
  }
  push(cmd.length);
  return segments;
}
// Where each heredoc body starts and ends. Without the closing word, it goes to the end of the command.
function heredocBodies(cmd) {
  const bodies = [];
  for (const m of cmd.matchAll(/(?<!<)<<(?!<)-?[ \t]*(['"]?)([\w-]+)\1/g)) {
    const from = cmd.indexOf("\n", m.index);
    if (from < 0) continue;
    const close = new RegExp("\\n[ \\t]*" + m[2] + "[ \\t]*(?=\\n|$)").exec(cmd.slice(from));
    bodies.push([from, close ? from + close.index + close[0].length : cmd.length]);
  }
  return bodies;
}

const blank = (s) => s.replace(/[^\n]/g, " ");

// The words that a search command looks for are data: grep "rm -rf" file.
// A string that could hide a separator, a substitution or an escaped quote stays in the check.
const SEARCH = /^\s*(?:rtk\s+)?(?:(?:git\s+)?(?:grep|egrep|rg)|findstr|select-string|sls|get-process|gps)\s/i;
const PLAIN_STRING = /"[^"\n;&`\\]*(?:\\[^"'\n;&`][^"\n;&`\\]*)*"|'[^'\n;&]*'/g;
function blankSearchWords(text) {
  if (!SEARCH.test(text) || /\\["']|`/.test(text)) return text;
  return text.replace(PLAIN_STRING, (s) => (/\$\(|\s\|\s/.test(s) ? s : blank(s)));
}
// PowerShell: Where-Object Name -match 'docker|diskpart'
function blankMatchWords(text) {
  return text.replace(/(\s-(?:not)?(?:match|like)\s+)'([^'\n;&]*)'/gi, (s, op, words) => (/\s\|\s/.test(words) ? s : op + blank(words) + "  "));
}

// The body of python/node <<'EOF' is a program: only the delete calls of those languages matter in it.
// It goes through the whole check when the command can also run a shell.
const RUNS_SHELL = /\b(?:bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|source|eval|exec\w*|spawn\w*|popen|subprocess|system|child_process|__import__)\b|(?:^|[\s;&|])\.{1,2}\//i;
function blankScriptBodies(cmd) {
  if (RUNS_SHELL.test(cmd)) return cmd;
  return cmd.replace(/((?:^|[\n;&|])[ \t]*(?:python3?|py|node)\b[^\n|]*<<-?[ \t]*(['"])(\w+)\2[^\n]*\n)([\s\S]*?)(\n[ \t]*\3[ \t]*(?=\n|$))/g,
    (all, head, q, tag, body, tail) => (SCRIPT_DELETES.some((re) => re.test(body)) ? all : head + blank(body) + tail));
}
const SCRIPT_DELETES = DANGEROUS.filter((d) => d.script).map((d) => d.re);

// A delete is free inside the scratchpad of a Claude Code session, given by a literal path or by a variable that the
// same command sets to one: no "..", no short name, at least one level below the scratchpad.
const SCRATCHPAD = /^(?:[a-z]:|\/[a-z])\/users\/[^/]+\/appdata\/local\/temp\/claude\/(?:[^/]+\/){1,3}scratchpad\/+[^/*?]/i;
const OUTSIDE_LITERAL = /[$%~`(){}<>\[\]'"]/;
// Variables that surely hold a literal path: set at the very start of the command, once, as a statement of their own.
// The syntax must be the one of the tool, or the variable would be empty when the delete runs.
const ASSIGNMENT = {
  Bash: /^\s*([A-Za-z_]\w*)=(?:"([^"\\]*)"|'([^'\\]*)'|([^\s"'\\]+))\s*$/,
  PowerShell: /^\s*\$([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*$/,
};
// Commands that change a variable without "=".
const REASSIGNS = {
  Bash: "read|for|unset|local|declare|typeset|mapfile|readarray|select|getopts|printf",
  PowerShell: "for|foreach|param|set-variable|sv|remove-variable|clear-variable",
};
function literalVariables(cmd, segments, tool) {
  const found = new Map();
  const shape = ASSIGNMENT[tool];
  if (!shape || /\b(?:eval|source|iex|invoke-expression)\b|(?:^|[\s;&|])\.\s/i.test(cmd)) return found;
  for (const { text, end } of segments) {
    if (!text.trim()) continue;
    const m = shape.exec(text);
    // "S=x &" and "S=x |" set the variable in another process.
    if (!m || !/^(?:;|\n|&&|$)/.test(cmd.slice(end))) break;
    const value = m[2] ?? m[3] ?? m[4];
    const flags = tool === "Bash" ? "g" : "gi";
    const writes = cmd.match(new RegExp("(?<![\\w-])" + m[1] + "\\s*(?:[-+*/%?:]|\\?\\?)?=", flags)) || [];
    const others = new RegExp("\\b(?:" + REASSIGNS[tool] + ")\\b[^\\n;]*(?<!\\w)" + m[1] + "\\b", flags).test(cmd);
    if (writes.length === 1 && !others && !/\s/.test(value) && !OUTSIDE_LITERAL.test(value)) found.set(m[1], value);
  }
  return found;
}
function resolveVariables(target, variables) {
  return target.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, braced, plain) => variables.get(braced ?? plain) ?? all);
}
function isScratchpadDelete({ text, piped }, variables) {
  if (piped) return false;
  const cmd = text.replace(/\s\d?>\s*(?:\/dev\/null|\$null)(?=\s|$)/gi, " ").replace(/\s2>&1(?=\s|$)/g, " ").trim();
  if (!/^(?:rm|remove-item|ri)\s/i.test(cmd)) return false;
  // Every quote must wrap a whole word.
  if (/["']/.test(cmd.replace(/(^|\s)(["'])[^"']*\2(?=\s|$)/g, "$1"))) return false;
  const targets = [];
  const parts = split(cmd);
  for (let i = 1; i < parts.length; i++) {
    if (/^-(?:erroraction|ea)$/i.test(parts[i])) { i++; continue; }
    if (/^-(?:include|exclude|filter)/i.test(parts[i])) return false;
    if (!/^-/.test(parts[i])) targets.push(resolveVariables(parts[i], variables).replace(/\\/g, "/"));
  }
  return targets.length > 0 && targets.every((target) =>
    !OUTSIDE_LITERAL.test(target) && !target.split("/").includes("..") && SCRATCHPAD.test(target));
}

// The command as the patterns see it, with the harmless parts blanked out.
function checkedText(cmd, tool) {
  const code = blankScriptBodies(cmd);
  const segments = splitSegments(code, tool);
  const variables = literalVariables(cmd, segments, tool);
  let out = "", last = 0;
  for (const segment of segments) {
    out += code.slice(last, segment.start);
    out += isScratchpadDelete(segment, variables) ? blank(segment.text) : blankMatchWords(blankSearchWords(segment.text));
    last = segment.end;
  }
  return out + code.slice(last);
}

// Extra hints explaining why the path is dangerous.
function pathWarnings(cmd) {
  const w = [];
  if (/\$(?!(?:true|false|null)\b)[\w{(]|\$env:|%[a-z_]+%/i.test(cmd)) w.push(t("the path depends on a variable, and an empty variable becomes the drive root", "o caminho depende de uma variável, e variável vazia vira a raiz do disco"));
  if (/[a-z0-9]{1,6}~\d/i.test(cmd)) w.push(t("the path uses a Windows short name (like USERNA~1)", "o caminho usa nome curto do Windows (tipo USUARI~1)"));
  if (/(^|\s)["']?(?:[a-z]:)?[\\/]["']?(\s|$)|[a-z]:[\\/]?\*/i.test(cmd)) w.push(t("the target is a drive root", "o alvo é a raiz de um disco"));
  if (/(^|[\s"'])\/[a-z]\/[^\s]/i.test(cmd)) w.push(t("Git Bash style /c/... path, which can be converted without you noticing", "caminho no estilo /c/... do Git Bash, que pode ser convertido sem você ver"));
  return w;
}

function log(project, line) {
  if (NO_LOG) return;
  try {
    const dir = path.join(project, ".claude");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "no-wipe.log"), `[${new Date().toISOString()}] ${line}\n`);
  } catch { /* logging is optional */ }
}

function main() {
  const input = readInput();
  const cmd = String(input?.tool_input?.command ?? "");
  if (!cmd.trim()) process.exit(0);
  const project = PROJECT_DIR || input.cwd || process.cwd();
  const label = t("BLOCKED by no-wipe", "BLOQUEADO pelo no-wipe");

  const checked = checkedText(cmd, input.tool_name);
  const segments = commandWords(checked);
  const banned = BLOCK.find((b) => hasSequence(segments, b.words));
  if (banned) {
    log(project, `BLOCKED (${banned.name}): ${cmd}`);
    process.stderr.write(`${label}: "${banned.name}" ${t("is on the blocked list.", "está na lista de comandos proibidos.")}\n${MESSAGE}\n`);
    process.exit(2);
  }

  const hit = DANGEROUS.find((p) => p.re.test(checked));
  if (!hit || isSafeDelete(cmd)) process.exit(0);

  log(project, `BLOCKED (${hit.name}): ${cmd}`);
  const msg = [
    `${label}: ${hit.name}.`,
    ...pathWarnings(cmd).map((s) => `- ${t("Warning", "Atenção")}: ${s}.`),
    MESSAGE,
  ].join("\n");
  process.stderr.write(msg + "\n");
  process.exit(2);
}

main();
