// 受付と専用の常駐のテスト用の擬似コマンドと実行補助。実際の systemd・tmux・Claude には触れない。
import { spawn } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const HUB = join(
  resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  "src",
  "claude-rc-hub",
)

const TRUST_NO =
  "  Trust this folder?\n\n  ❯ No, cancel\n    Yes, I trust this folder\n"
const TRUST_YES =
  "  Trust this folder?\n\n    No, cancel\n  ❯ Yes, I trust this folder\n"
const CONNECTED = "·✔︎· Connected · x\n    Capacity: 0/32\n"

const READY = "·✔︎· Ready · x\n    Capacity: 0/32\n"

const LOG = `{ printf '%s' "$(basename "$0")"; for a in "$@"; do printf '\\t%s' "$a"; done; echo; } >> "$HOME/calls.log"`

const STUBS = {
  // 画面を $HOME/pane に持ち、送られたキーに応じて進める。pane がなければ終了したものとして失敗する
  tmux: `${LOG}
case "$*" in
  *new-session*) [ -e "$HOME/pane.first" ] && cp "$HOME/pane.first" "$HOME/pane"; exit 0 ;;
  *display-message*) cat "$HOME/pane_pid" 2>/dev/null || exit 1 ;;
  *capture-pane*) cat "$HOME/pane" 2>/dev/null || exit 1 ;;
  *send-keys*Down) cp "$HOME/pane.yes" "$HOME/pane" ;;
  *send-keys*Enter) cp "$HOME/pane.ok" "$HOME/pane" ;;
esac`,
  // enable --now で、今動いているプロセス（$HUB_PID）の接続先の記録を作る。$HOME/fail の回数だけ失敗する
  systemctl: `${LOG}
case "$*" in
*"disable --now"*|*restart*) case "$*" in *"\${STUB_FAIL_UNIT:-NONE}"*) echo "操作失敗" >&2; exit 1 ;; esac ;;
*"enable --now"*)
  n=$(cat "$HOME/fail" 2>/dev/null || echo 0)
  if [ "$n" -gt 0 ]; then echo $((n-1)) > "$HOME/fail"; echo "起動失敗" >&2; exit 1; fi
  [ -z "\${HUB_POINTER_DIR:-}" ] || "$HOME/bin/write-pointer" "$HUB_POINTER_DIR" "$HUB_PID" ;;
esac`,
  "write-pointer": `d="$HOME/.claude/projects/p-$(printf %s "$1" | cksum | cut -d' ' -f1)"; mkdir -p "$d"
/usr/bin/python3 - "$1" "$2" > "$d/bridge-pointer.json" <<'P'
import json, sys
started = open(f"/proc/{sys.argv[2]}/stat").read().rsplit(")", 1)[1].split()[19]
print(json.dumps({"environmentId": "env_new", "dir": sys.argv[1], "pid": int(sys.argv[2]), "procStart": started}))
P`,
  // 判定の答えを $HOME/answer から返す。標準入力は $HOME/claude.stdin に残す
  claude: `${LOG}
case "$1" in
  --version) cat "$HOME/version" 2>/dev/null; exit 0 ;;
  update) [ ! -e "$HOME/update-fails" ] || exit 1; echo "2.0.0 (Claude Code)" > "$HOME/version"; exit 0 ;;
  remote-control) cat "$HOME/remote-control-error" 2>/dev/null; exit 1 ;;
esac
cat > "$HOME/claude.stdin"
[ ! -e "$HOME/answer" ] || cat "$HOME/answer"`,
}

/** 一時ホーム・常駐ディレクトリ（root）・配下のフォルダ（proj）を用意する */
export function makeHub({ config = true } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hub")))
  const bin = join(home, "bin")
  mkdirSync(bin)
  const stub = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  for (const [name, body] of Object.entries(STUBS)) stub(name, body)
  // 利用者のシェルの設定で PATH が決まる状態を再現する
  writeFileSync(join(home, ".bashrc"), `export PATH="${bin}:/usr/bin:/bin"\n`)
  const root = join(home, "git")
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  if (config) {
    mkdirSync(join(home, ".config", "claude-rc-hub"), { recursive: true })
    writeFileSync(
      join(home, ".config/claude-rc-hub/claude-rc-hub.env"),
      `# x\nCLAUDE_RC_HUB_ROOT='${root}'\n`,
    )
  }
  const write = (name, text) => writeFileSync(join(home, name), text)
  const screens = (first) => {
    write("pane.first", first)
    write("pane.yes", TRUST_YES)
    write("pane.ok", CONNECTED)
  }
  const run = (args, { env = {}, input = "" } = {}) =>
    new Promise((done) => {
      const p = spawn(HUB, args, {
        env: {
          HOME: home,
          PATH: `${bin}:/usr/bin:/bin`,
          HUB_PID: String(process.pid),
          ...env,
        },
        cwd: home,
      })
      let out = ""
      let err = ""
      p.stdout.on("data", (d) => (out += d))
      p.stderr.on("data", (d) => (err += d))
      p.stdin.on("error", () => {})
      p.stdin.end(input)
      p.on("close", (status) => done({ status, out, err }))
    })
  /** 判定の答え。true にする項目の名前を並べる */
  const answer = (...yes) =>
    write(
      "answer",
      JSON.stringify({
        structured_output: Object.fromEntries(
          ["cause_unknown", "design_decision", "risky_area", "vague_goal"].map(
            (k) => [k, yes.includes(k)],
          ),
        ),
      }),
    )
  const calls = (name) =>
    existsSync(join(home, "calls.log"))
      ? readFileSync(join(home, "calls.log"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => l.split("\t"))
          .filter((c) => !name || c[0] === name)
      : []
  return { home, bin, root, proj, stub, write, screens, run, answer, calls }
}

export { CONNECTED, READY, TRUST_NO, TRUST_YES }
