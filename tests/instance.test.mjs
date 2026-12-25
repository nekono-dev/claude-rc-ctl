import assert from "node:assert/strict"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { CTL, makeEnv } from "./helpers.mjs"

const proj = (e, name) => {
  const d = join(e.home, name)
  mkdirSync(d, { recursive: true })
  return d
}

test("登録すると作業ディレクトリが保存され、サービスが有効化と同時に起動される", () => {
  const e = makeEnv()
  const d = proj(e, "alpha")
  const r = e.run(CTL, ["add", d, "a1"])
  assert.equal(r.status, 0, r.err)
  assert.match(
    readFileSync(join(e.confDir, "a1.env"), "utf8"),
    new RegExp(`^CLAUDE_RC_DIR=${d}$`, "m"),
  )
  assert.ok(
    e.calls().includes("systemctl --user enable --now claude-rc@a1.service"),
  )
})

test("名前を省略するとディレクトリ名が登録名になる", () => {
  const e = makeEnv()
  const r = e.run(CTL, ["add", proj(e, "beta")])
  assert.equal(r.status, 0, r.err)
  assert.ok(existsSync(join(e.confDir, "beta.env")))
})

test("登録解除するとサービスが無効化と同時に停止され、登録情報が削除される", () => {
  const e = makeEnv()
  e.run(CTL, ["add", proj(e, "gamma"), "g"])
  const r = e.run(CTL, ["remove", "g"])
  assert.equal(r.status, 0, r.err)
  assert.ok(
    e.calls().includes("systemctl --user disable --now claude-rc@g.service"),
  )
  assert.ok(!existsSync(join(e.confDir, "g.env")))
})

test("一覧に名前・状態・作業ディレクトリが1行ずつ表示される", () => {
  const e = makeEnv()
  e.register("one", "/work/one")
  e.register("two", "/work/two")
  const r = e.run(CTL, ["list"])
  assert.equal(r.status, 0, r.err)
  const lines = r.out.trim().split("\n")
  assert.match(lines[0], /^NAME\s+STATE\s+DIR$/)
  assert.match(
    lines.find((l) => l.startsWith("one")),
    /^one\s+active\s+\/work\/one$/,
  )
  assert.match(
    lines.find((l) => l.startsWith("two")),
    /^two\s+active\s+\/work\/two$/,
  )
})

test("起動・停止・再起動・状態表示が対象のサービスへ渡される", () => {
  const e = makeEnv()
  e.register("svc", "/work/svc")
  for (const c of ["start", "stop", "restart", "status"]) {
    const r = e.run(CTL, [c, "svc"])
    assert.equal(r.status, 0, r.err)
    assert.ok(
      e.calls().includes(`systemctl --user ${c} claude-rc@svc.service`),
      c,
    )
  }
})

test("接続を指示すると対象専用の tmux ソケットへ接続する", () => {
  const e = makeEnv()
  e.register("svc", "/work/svc")
  e.run(CTL, ["attach", "svc"])
  assert.ok(e.calls().includes("tmux -L claude-rc-svc attach -t svc"))
})

test("ログ表示で画面出力とジャーナルの両方が表示される", () => {
  const e = makeEnv()
  e.register("svc", "/work/svc")
  const r = e.run(CTL, ["logs", "svc"])
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, /PANE_OUTPUT/)
  assert.match(r.out, /JOURNAL_OUTPUT/)
  assert.ok(
    e
      .calls()
      .includes("journalctl --user -u claude-rc@svc.service -n 30 --no-pager"),
  )
})

test("不正な名前・存在しないディレクトリ・登録済みの名前は登録情報を作らずに失敗する", () => {
  const e = makeEnv()
  const d = proj(e, "delta")
  let r = e.run(CTL, ["add", d, "bad name"])
  assert.notEqual(r.status, 0)
  assert.ok(!existsSync(join(e.confDir, "bad name.env")))

  r = e.run(CTL, ["add", join(e.home, "missing"), "m"])
  assert.notEqual(r.status, 0)
  assert.ok(!existsSync(join(e.confDir, "m.env")))

  assert.equal(e.run(CTL, ["add", d, "dup"]).status, 0)
  const before = readFileSync(join(e.confDir, "dup.env"), "utf8")
  const enables = e.calls().filter((c) => c.includes("enable --now")).length
  r = e.run(CTL, ["add", proj(e, "other"), "dup"])
  assert.notEqual(r.status, 0)
  assert.equal(readFileSync(join(e.confDir, "dup.env"), "utf8"), before)
  assert.equal(
    e.calls().filter((c) => c.includes("enable --now")).length,
    enables,
  )
})

test("git でないディレクトリと未信頼のディレクトリに警告が表示される", () => {
  const e = makeEnv()
  const plain = proj(e, "plain")
  let r = e.run(CTL, ["add", "--spawn", "worktree", plain, "p"])
  assert.match(r.err, /git リポジトリではない/)
  assert.match(r.err, /未信頼/)

  r = e.run(CTL, ["add", proj(e, "plain2"), "p2"])
  assert.doesNotMatch(r.err, /git リポジトリではない/)

  const repo = proj(e, "repo")
  e.run("git", ["-C", repo, "init", "-q"])
  writeFileSync(
    join(e.home, ".claude.json"),
    JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } }),
  )
  r = e.run(CTL, ["add", repo, "r"])
  assert.equal(r.status, 0, r.err)
  assert.doesNotMatch(r.err, /git リポジトリではない/)
  assert.doesNotMatch(r.err, /未信頼/)
})

test("登録済みが10件のとき一覧表示が3秒以内に終わる", () => {
  const e = makeEnv()
  for (let i = 0; i < 10; i++) e.register(`inst${i}`, `/work/${i}`)
  const r = e.run(CTL, ["list"])
  assert.equal(r.status, 0, r.err)
  assert.equal(r.out.trim().split("\n").length, 11)
  assert.ok(r.ms < 3000, `${r.ms}ms`)
})

test("起動方式を省略すると保存されず、指定するとその値が保存される", () => {
  const e = makeEnv()
  assert.equal(e.run(CTL, ["add", proj(e, "s1"), "s1"]).status, 0)
  assert.doesNotMatch(
    readFileSync(join(e.confDir, "s1.env"), "utf8"),
    /CLAUDE_RC_SPAWN/,
  )

  const repo = proj(e, "s2")
  e.run("git", ["-C", repo, "init", "-q"])
  assert.equal(e.run(CTL, ["add", "--spawn", "worktree", repo, "s2"]).status, 0)
  assert.match(
    readFileSync(join(e.confDir, "s2.env"), "utf8"),
    /^CLAUDE_RC_SPAWN=worktree$/m,
  )

  assert.equal(
    e.run(CTL, ["add", "--spawn=same-dir", proj(e, "s3"), "s3"]).status,
    0,
  )
  assert.match(
    readFileSync(join(e.confDir, "s3.env"), "utf8"),
    /^CLAUDE_RC_SPAWN=same-dir$/m,
  )
})

test("不正な起動方式では登録情報を作らずに失敗する", () => {
  const e = makeEnv()
  const r = e.run(CTL, ["add", "--spawn", "session", proj(e, "bad"), "bad"])
  assert.notEqual(r.status, 0)
  assert.match(r.err, /same-dir か worktree/)
  assert.ok(!existsSync(join(e.confDir, "bad.env")))
  assert.ok(!e.calls().some((c) => c.includes("enable --now")))
})

test("登録名の代わりにディレクトリを指定して操作できる", () => {
  const e = makeEnv()
  const d = proj(e, "my proj")
  assert.equal(e.run(CTL, ["add", d, "p1"]).status, 0)
  symlinkSync(d, join(e.home, "link"))
  for (const [target, cwd] of [
    ["./my proj", e.home],
    ["my proj", e.home],
    ["my proj/", e.home],
    ["./link", e.home],
    [d, e.home],
    [".", d],
  ]) {
    const before = e.calls().length
    const r = e.run(CTL, ["attach", target], {}, cwd)
    assert.equal(r.status, 0, r.err)
    assert.deepEqual(
      e.calls().slice(before),
      ["tmux -L claude-rc-p1 attach -t p1"],
      target,
    )
  }
  for (const c of ["start", "stop", "restart", "status"]) {
    assert.equal(e.run(CTL, [c, "."], {}, d).status, 0)
    assert.ok(e.calls().includes(`systemctl --user ${c} claude-rc@p1.service`))
  }
  assert.equal(e.run(CTL, ["logs", "."], {}, d).status, 0)
  assert.ok(
    e
      .calls()
      .some((c) => c.startsWith("journalctl --user -u claude-rc@p1.service")),
  )
  const m = e.run(CTL, ["maintain", "--dry-run", "."], {}, d)
  assert.equal(m.status, 0, m.err)
  assert.ok(
    e.calls().includes("systemctl --user is-active claude-rc@p1.service"),
  )

  const r = e.run(CTL, ["remove", "."], {}, d)
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, /登録解除しました: p1/)
  assert.ok(
    e.calls().includes("systemctl --user disable --now claude-rc@p1.service"),
  )
  assert.ok(!existsSync(join(e.confDir, "p1.env")))
  assert.ok(existsSync(d))
})

test("登録名とディレクトリの綴りが同じときは登録名を優先し、./ を付けるとディレクトリになる", () => {
  const e = makeEnv()
  e.register("same", "/work/other")
  e.register("local", proj(e, "same"))
  e.run(CTL, ["attach", "same"])
  assert.ok(e.calls().includes("tmux -L claude-rc-same attach -t same"))
  e.run(CTL, ["attach", "./same"])
  assert.ok(e.calls().includes("tmux -L claude-rc-local attach -t local"))
})

test("削除済みのディレクトリの登録も、パスを指定して解除できる", () => {
  const e = makeEnv()
  const d = proj(e, "gone")
  e.register("g", d)
  rmSync(d, { recursive: true })
  const r = e.run(CTL, ["remove", "./gone"])
  assert.equal(r.status, 0, r.err)
  assert.ok(!existsSync(join(e.confDir, "g.env")))
})

test("未登録のディレクトリと、複数の登録があるディレクトリでは何もせずに失敗する", () => {
  const e = makeEnv()
  const d = proj(e, "multi")
  let r = e.run(CTL, ["remove", "."], {}, d)
  assert.notEqual(r.status, 0)
  assert.match(r.err, /未登録です/)

  e.register("m1", d)
  e.register("m2", d)
  // 登録したディレクトリの下は対象にしない
  r = e.run(CTL, ["remove", "."], {}, proj(e, "multi/sub"))
  assert.notEqual(r.status, 0)
  assert.match(r.err, /未登録です/)

  r = e.run(CTL, ["remove", "."], {}, d)
  assert.notEqual(r.status, 0)
  assert.match(r.err, /複数の登録があります.*m1 m2/)
  assert.ok(existsSync(join(e.confDir, "m1.env")))
  assert.ok(existsSync(join(e.confDir, "m2.env")))
  assert.deepEqual(e.calls(), [])
})
