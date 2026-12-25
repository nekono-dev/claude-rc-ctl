// テスト用の擬似コマンドと実行補助。インストーラを実機なしで検証する。
import { spawnSync } from "node:child_process"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const LOG = `echo "$(basename "$0") $*" >> "$HOME/calls.log"`

const STUBS = {
  // STUB_FAIL に含まれる操作は失敗する。enable は本物と同じ場所にリンクを置く。is-active は受付のリンクの有無で答える
  systemctl: `${LOG}
W="$HOME/.config/systemd/user/default.target.wants"
[ -z "\${STUB_FAIL:-}" ] || case "$*" in *"$STUB_FAIL"*) exit 1 ;; esac
case "$*" in
  *"enable --now claude-rc-hub.service") mkdir -p "$W"; : > "$W/claude-rc-hub.service" ;;
  *is-active*) [ -e "$W/claude-rc-hub.service" ] || exit 3 ;;
esac
exit 0`,
  tmux: LOG,
  claude: LOG,
  loginctl: `echo "\${STUB_LINGER:-yes}"`,
  // 昇格コマンドは失敗させ、呼ばれたことを記録する
  sudo: `${LOG}
exit 99`,
  // STUB_UID が設定されていれば id -u の結果を差し替える
  id: `if [ "\${1:-}" = "-u" ] && [ -n "\${STUB_UID:-}" ]; then echo "$STUB_UID"; exit 0; fi
exec /usr/bin/id "$@"`,
}

/** 一時ホームと擬似コマンド群を持つ実行環境を作る */
export function makeEnv() {
  const home = mkdtempSync(join(tmpdir(), "rc"))
  const bin = join(home, "stubs")
  mkdirSync(bin)
  for (const [name, body] of Object.entries(STUBS)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const env = {
    HOME: home,
    PATH: `${bin}:/usr/bin:/bin`,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.test",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.test",
  }
  const run = (cmd, args = [], extra = {}, cwd = home) => {
    const t0 = Date.now()
    const r = spawnSync(cmd, args, {
      env: { ...env, ...extra },
      encoding: "utf8",
      cwd,
    })
    return {
      status: r.status,
      out: r.stdout,
      err: r.stderr,
      ms: Date.now() - t0,
    }
  }
  const calls = () => {
    const f = join(home, "calls.log")
    return existsSync(f)
      ? readFileSync(f, "utf8").split("\n").filter(Boolean)
      : []
  }
  const root = join(home, "my git")
  mkdirSync(root)
  return { home, bin, root, env, run, calls }
}

/** 常駐ディレクトリの指定と、信頼への同意 */
export const agree = (e, dir = e.root) => [
  "--set",
  `CLAUDE_RC_HUB_ROOT=${dir}`,
  "--set",
  `CLAUDE_RC_HUB_TRUST=${dir}`,
]

/** 取得元となる一時 git リポジトリ（src と installer のコピー）を作る */
export function makeRepo(e) {
  const dir = mkdtempSync(join(tmpdir(), "rcrepo"))
  for (const d of ["src", "installer"])
    cpSync(join(ROOT, d), join(dir, d), { recursive: true })
  const git = (...a) => e.run("git", ["-C", dir, ...a])
  git("init", "-q", "-b", "main")
  git("add", "-A")
  git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "init")
  const head = () => git("rev-parse", "HEAD").out.trim()
  const commit = () => {
    writeFileSync(join(dir, "src", "marker"), `${Date.now()}${Math.random()}\n`)
    git("add", "-A")
    git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "next")
    return head()
  }
  /** 現在のコミットからブランチを作る（作成後は main に戻る）。新しいコミットを積んで返す */
  const branch = (name) => {
    git("checkout", "-q", "-b", name)
    const c = commit()
    git("checkout", "-q", "main")
    return c
  }
  const tag = (name) => git("tag", name)
  return { dir, git, head, commit, branch, tag, url: `file://${dir}` }
}

/** 取得元の現在のコミットに固定した install.sh を生成して返す（ref は参照の完全名） */
export function buildInstaller(e, repo, ref = "refs/heads/main") {
  const r = e.run("sh", [
    join(ROOT, "installer", "build-bootstrap.sh"),
    ref,
    repo.head(),
    repo.url,
  ])
  if (r.status !== 0) throw new Error(`生成に失敗: ${r.err}`)
  const path = join(e.home, "install.sh")
  writeFileSync(path, r.out)
  return path
}

/** 取得元・install.sh を用意して install を実行する */
export function installFixture(e, extra = {}, installArgs = agree(e)) {
  const repo = makeRepo(e)
  const script = buildInstaller(e, repo)
  const res = e.run("sh", [script, "install", ...installArgs], extra)
  return {
    repo,
    script,
    res,
    dir: join(e.home, ".local", "share", "claude-rc-hub"),
  }
}
