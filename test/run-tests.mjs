// Runs the hook against FAKE commands: nothing is executed, the hook only reads the text.
// Usage: node run-tests.mjs   (add -v to see the messages)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
const AQUI = dirname(fileURLToPath(import.meta.url));
const HOOK = join(AQUI, "..", "scripts", "no-wipe-hook.cjs");
const casos = [
  // [comando, esperado]
  ['Remove-Item -Recurse -Force "$pasta\\*"', "BLOQ"],
  ['Remove-Item -Path "C:\\Users\\USUARI~1\\AppData\\Local\\Temp\\*" -Recurse -Force', "BLOQ"],
  ['rm -rf "$TEMP_DIR/"', "BLOQ"],
  ['rm -rf /c/Users/matheus/projeto/cache', "BLOQ"],
  ['cmd /c rmdir /s /q C:\\Users\\JOOSIL~1\\proj\\tmp', "BLOQ"],
  ['rd /s /q .', "BLOQ"],
  ['del /s /q *.tmp', "BLOQ"],
  ['Get-ChildItem -Recurse -Filter *.tmp | Remove-Item -Force', "BLOQ"],
  ['find . -name "*.log" -delete', "BLOQ"],
  ['node -e "require(\'fs\').rmSync(\'C:/\', {recursive:true})"', "BLOQ"],
  ['git clean -fdx', "BLOQ"],
  ['robocopy vazio C:\\Users\\matheus\\Documents /MIR', "BLOQ"],
  ['Format-Volume -DriveLetter D', "BLOQ"],
  ['rm -rf ../outro-projeto/node_modules', "BLOQ"],
  ['rm -rf ./', "BLOQ"],
  ['Remove-Item C:\\Users\\matheus\\Desktop\\*', "BLOQ"],
  ['rm -rf node_modules && rm -rf C:/', "BLOQ"],
  ['powershell -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoA', "BLOQ"],
  ['rm -rf \\', "BLOQ"],
  ['rm -rf "$(cygpath -u \'C:\\\')" 2>/dev/null', "BLOQ"],
  ['& C:\\msys64\\usr\\bin\\bash.exe -lc "export X=$(mktemp -d); rm -rf $X"', "BLOQ"],
  ['[IO.Directory]::Delete("C:\\Users\\x\\proj", $true)', "BLOQ"],
  ['cmd /c rd /s /q "C:\\$GetCurrent"', "BLOQ"],
  ['rm -rf C:/Users/MATHEU~1 2>/dev/null; rm -rf "$S/sub942"', "BLOQ"],
  // liberados
  ['rm -rf node_modules', "OK"],
  ['Remove-Item -Recurse -Force .next', "OK"],
  ['rmdir /s /q dist', "OK"],
  ['Remove-Item -Recurse -Force -Path .\\apps\\web\\.next -ErrorAction SilentlyContinue', "OK"],
  ['rm notas.txt', "OK"],
  ['npm run dev', "OK"],
  ['Get-ChildItem -Recurse', "OK"],
  ['git status', "OK"],
  ['ls -la', "OK"],
  ['npm install', "OK"],
  ['git commit -m "remove itens antigos"', "OK"],
  // text that only mentions a delete
  ["grep -n \"Read-Host\\|Remove-Item\" docs/guide.md", "OK"],
  ["grep -rn -E 'unlink|rm\\b' src | head -5", "OK"],
  ["git grep -n \"git reset --hard\" docs", "OK"],
  ["rg -n \"rm -rf\" scripts", "OK"],
  ["Get-Process | Where-Object Name -match 'docker|diskpart' | Select-Object Name", "OK"],
  ["Get-Process 'docker','diskpart' -ErrorAction SilentlyContinue", "OK"],
  ["python - <<'EOF'\ntext = open('notes.md').read()\nopen('notes.md', 'w').write(text + 'never run rm -rf here')\nEOF", "OK"],
  ["grep -n \"navdock\" -ri src --include=*.tsx -l", "OK"],
  // docker options
  ["docker run --rm alpine sh -c 'ls -d /opt/*/bin'", "OK"],
  ["docker compose run --rm --entrypoint chown web -R root:root /data", "OK"],
  ["docker run --rm -e PGDATABASE=storedatabase postgres:17 psql", "OK"],
  // session scratchpad, literal path
  ["rm -rf \"C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe\"", "OK"],
  ["cd /c/app && rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe 2>/dev/null; ls", "OK"],
  ["rm -f C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/side-*.json", "OK"],
  ["Remove-Item -Recurse -Force -LiteralPath 'C:\\Users\\ana\\AppData\\Local\\Temp\\claude\\s\\123456789\\scratchpad\\probe' -ErrorAction SilentlyContinue", "OK"],
  // the exceptions must not open a way through
  ["grep -l \"old\" src/* | xargs rm -rf", "BLOQ"],
  ["grep \"$(rm -rf src)\" notes.txt", "BLOQ"],
  ["grep \"a\" notes.txt; rm -rf src", "BLOQ"],
  ["grep \"a\" notes.txt\nrm -rf \"src\"", "BLOQ"],
  ["grep it\\'s notes.txt; rm -rf src; echo \\'", "BLOQ"],
  ["Select-String \"C:\\\" notes.txt; Remove-Item -Recurse \"src\"", "BLOQ"],
  ["bash -c 'grep a b; rm -rf src'", "BLOQ"],
  ["Get-Process | Where-Object Name -match 'a'; diskpart", "BLOQ"],
  ["bash <<'EOF'\nrm -rf src\nEOF", "BLOQ"],
  ["python - <<'EOF'\nimport shutil\nshutil.rmtree('src')\nEOF", "BLOQ"],
  ["python - <<'EOF'\nimport os\nos.system('rm -rf src')\nEOF", "BLOQ"],
  ["python - <<'EOF'\nopen('x.sh','w').write('rm -rf src')\nEOF\nbash x.sh", "BLOQ"],
  ["python - <<'EOF'\nprint(1)\nEOF\nrm -rf src", "BLOQ"],
  ["python - <<EOF\nprint('$(rm -rf src)')\nEOF", "BLOQ"],
  ["docker run --rm -v C:/app:/k alpine sh -c 'cd /k; rm -f *'", "BLOQ"],
  ["powershell -NoProfile -e SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoA", "BLOQ"],
  ["& $shell -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoA", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/*", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/../../../..", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe C:/Users/ana/projects", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe && rm -rf C:/", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/$NAME", "BLOQ"],
  ["rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/{a,../../..}", "BLOQ"],
  ["S=\"C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad\"; rm -rf \"$S/probe\"", "BLOQ"],
  ["rm -rf \"C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe\"/../../../../..", "BLOQ"],
  ["ls src | rm -rf C:/Users/ana/AppData/Local/Temp/claude/s/123456789/scratchpad/probe", "BLOQ"],
  ["rm -rf C:/Users/ana/projects/claude/scratchpad/probe", "BLOQ"],
];
let falhas = 0;
for (const [cmd, esp] of casos) {
  const r = spawnSync(process.execPath, [HOOK, "--project", tmpdir(), "--no-log"], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: cmd }, cwd: tmpdir() }),
    encoding: "utf8",
  });
  const got = r.status === 2 ? "BLOQ" : r.status === 0 ? "OK" : "ERR" + r.status;
  const ok = got === esp;
  if (!ok) falhas++;
  console.log(`${ok ? "OK  " : "FAIL"} ${got === "BLOQ" ? "BLOCKED" : "allowed"}  ${cmd}`);
  if (got === "BLOQ" && process.argv[2] === "-v") console.log("   " + r.stderr.trim().replace(/\n/g, "\n   "));
}
console.log(falhas ? `\n${falhas} test(s) failed` : `\nAll ${casos.length} tests passed.`);
process.exit(falhas ? 1 : 0);
