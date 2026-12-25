import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import test from "node:test"
import {
  agree,
  buildInstaller,
  installFixture,
  makeEnv,
  makeRepo,
} from "./helpers.mjs"

const CONF = ".config/claude-rc-hub/claude-rc-hub.env"
const UNITS = ".config/systemd/user"

/** 失敗し、サービスも設定もコマンドも置いていないこと */
const refused = (e, res, message) => {
  assert.notEqual(res.status, 0)
  assert.match(res.err, message)
  for (const f of [CONF, `${UNITS}/claude-rc-hub.service`, ".local/bin"])
    assert.ok(!existsSync(join(e.home, f)), f)
  assert.ok(!e.calls().some((c) => c.includes("enable")))
}

test("受付と保守が動き始め、2回実行しても結果が変わらない", () => {
  const e = makeEnv()
  const { script, res, dir } = installFixture(e)
  assert.equal(res.status, 0, res.err)
  const files = ["", "@", "-maint"].map((s) => `claude-rc-hub${s}.service`)
  const read = () =>
    [...files.map((f) => `${UNITS}/${f}`), CONF].map((f) =>
      readFileSync(join(e.home, f), "utf8"),
    )
  const first = read()
  for (const text of first.slice(0, 3))
    assert.match(text, new RegExp(`^ExecStart=${dir}/src/claude-rc-hub `, "m"))
  assert.match(first[3], new RegExp(`CLAUDE_RC_HUB_ROOT='${e.root}'`))
  assert.match(first[3], new RegExp(`CLAUDE_RC_HUB_CLAUDE='${e.bin}/claude'`))
  assert.equal(statSync(join(e.home, CONF)).mode & 0o777, 0o600)
  for (const unit of ["claude-rc-hub.service", "claude-rc-hub-maint.timer"])
    assert.ok(e.calls().includes(`systemctl --user enable --now ${unit}`))

  // 2回目は、設定の指定を省いても前の値を使う。動いている常駐は再起動しない
  const again = e.run("sh", [script, "install"])
  assert.equal(again.status, 0, again.err)
  assert.deepEqual(read(), first)
  assert.ok(!e.calls().some((c) => c.includes("restart")))
})

test("常駐ディレクトリの指定や同意がなければ、理由を示して何も置かない", () => {
  const e = makeEnv()
  const only = agree(e).slice(0, 2)
  const { script, res } = installFixture(e, {}, [])
  refused(e, res, /常駐ディレクトリを指定してください/)
  for (const [args, message] of [
    [only, /確認なしで動くことがあります/],
    [[...only, "--set", "CLAUDE_RC_HUB_TRUST=yes"], /同意が必要です/],
    [agree(e, "git"), /絶対パス/],
    [agree(e, join(e.home, "none")), /常駐ディレクトリがありません/],
    [agree(e, "/"), /常駐ディレクトリにできません/],
  ])
    refused(e, e.run("sh", [script, "install", ...args]), message)
})

test("旧 claude-rc-ctl や、同じフォルダの別の常駐があれば中止する", async () => {
  const e = makeEnv()
  mkdirSync(join(e.home, UNITS), { recursive: true })
  writeFileSync(join(e.home, UNITS, "claude-rc@.service"), "")
  refused(e, installFixture(e).res, /claude-rc-ctl self uninstall --purge/)

  const o = makeEnv()
  const other = spawn("sh", ["-c", "read x", "claude", "remote-control"], {
    cwd: o.root,
  })
  await new Promise((r) => other.once("spawn", r))
  try {
    refused(o, installFixture(o).res, new RegExp(`番号 ${other.pid}）`))
  } finally {
    other.kill()
  }
})

test("claude がない環境や、ユーザーの systemd がない環境では何も置かない", () => {
  const e = makeEnv()
  chmodSync(join(e.bin, "claude"), 0o644)
  refused(e, installFixture(e).res, /claude が見つかりません/)
  const s = makeEnv()
  const res = installFixture(s, { STUB_FAIL: "show-environment" }).res
  refused(s, res, /systemctl --user が使えません/)
})

test("導入したまま常駐ディレクトリは変えられず、別の場所では同意し直す", () => {
  const e = makeEnv()
  const { script, res } = installFixture(e)
  assert.equal(res.status, 0, res.err)
  const next = join(e.home, "next")
  mkdirSync(next)
  const install = (args) => e.run("sh", [script, "install", ...args])
  assert.match(install(agree(e, next)).err, /導入したまま/)
  assert.equal(e.run("sh", [script, "uninstall"]).status, 0)
  assert.match(install(agree(e, next).slice(0, 2)).err, /同意が必要です/)
  const ok = install(agree(e, next))
  assert.equal(ok.status, 0, ok.err)
  assert.match(readFileSync(join(e.home, CONF), "utf8"), /ROOT='.*\/next'/)
})

test("リンクで指定した常駐ディレクトリは実体で比べる。linger が無効なら案内する", () => {
  const e = makeEnv()
  const link = join(e.home, "link")
  symlinkSync(e.root, link)
  const args = [...agree(e, link).slice(0, 2), ...agree(e).slice(2)]
  const { res } = installFixture(e, { STUB_LINGER: "no" }, args)
  assert.equal(res.status, 0, res.err)
  assert.match(res.err, /loginctl enable-linger/)
})

test("受付を起動できなければ、確認方法を示して失敗する", () => {
  const e = makeEnv()
  const fail = { STUB_FAIL: "enable --now claude-rc-hub.service" }
  const { res } = installFixture(e, fail)
  assert.notEqual(res.status, 0)
  assert.match(res.err, /journalctl --user -u claude-rc-hub.service/)
})

test("管理者として実行すると何も変更せずに失敗する", () => {
  const e = makeEnv()
  const repo = makeRepo(e)
  const script = buildInstaller(e, repo)
  const r = e.run("sh", [script, "install"], { STUB_UID: "0" })
  assert.notEqual(r.status, 0)
  assert.match(r.err, /一般ユーザー/)
  assert.ok(!existsSync(join(e.home, ".local")))
  assert.ok(!existsSync(join(e.home, ".config")))
})

test("ブランチ名を指定して導入すると導入先がそのブランチの先頭になる", () => {
  const e = makeEnv()
  const repo = makeRepo(e)
  const onFeat = repo.branch("feat/x")
  const script = buildInstaller(e, repo)
  const r = e.run("sh", [script, "install", "--ref", "feat/x", ...agree(e)])
  assert.equal(r.status, 0, r.err)
  const dir = join(e.home, ".local", "share", "claude-rc-hub")
  assert.equal(
    e.run("git", ["-C", dir, "rev-parse", "HEAD"]).out.trim(),
    onFeat,
  )
  const ctl = join(e.home, ".local", "bin", "claude-rc-hub")
  assert.match(e.run(ctl, ["status"]).out, /参照:\s+feat\/x（branch）/)
  // install.sh の update は埋め込みコミットへ戻さず、導入中のブランチに追従する
  repo.git("checkout", "-q", "feat/x")
  const next = repo.commit()
  repo.git("checkout", "-q", "main")
  const up = e.run("sh", [script, "update"])
  assert.equal(up.status, 0, up.err)
  assert.equal(e.run("git", ["-C", dir, "rev-parse", "HEAD"]).out.trim(), next)
})
