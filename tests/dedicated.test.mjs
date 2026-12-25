import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
} from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { CONNECTED, READY, TRUST_NO, makeHub } from "./hub-helpers.mjs"

const keys = (h) =>
  h
    .calls("tmux")
    .filter((c) => c.includes("send-keys"))
    .map((c) => c.at(-1))

test("start: 信頼済みのフォルダでは、キーを送らずに接続を待つ", async () => {
  const h = makeHub()
  h.screens(CONNECTED)
  const r = await h.run(["start", h.proj])
  assert.equal(r.status, 0, r.err)
  assert.deepEqual(keys(h), [])
  const made = h.calls("tmux").find((c) => c.includes("new-session"))
  assert.equal(made[made.indexOf("-c") + 1], h.proj)
  assert.match(
    made.at(-1),
    /claude remote-control --spawn same-dir --permission-mode auto --no-create-session-in-dir --keep-environment$/,
  )
})

test("start: セッションがまだない画面（Ready）でも、つながったとみなす", async () => {
  const h = makeHub()
  h.screens(READY)
  const r = await h.run(["start", h.proj])
  assert.equal(r.status, 0, r.err)
})

const pointer = (h, name, env, ageSeconds = 0) => {
  const path = join(".claude/projects/x", name)
  mkdirSync(join(h.home, ".claude/projects/x"), { recursive: true })
  h.write(path, JSON.stringify({ environmentId: env, dir: h.proj }))
  const at = new Date(Date.now() - ageSeconds * 1000)
  utimesSync(join(h.home, path), at, at)
}
const envIn = (h, name) =>
  JSON.parse(readFileSync(join(h.home, ".claude/projects/x", name), "utf8"))
    .environmentId

test("start: 以前の起動で残った接続先の記録を写し、元の記録も残す", async () => {
  const h = makeHub()
  h.screens(READY)
  pointer(h, "bridge-pointer.json", "env_before", 60)
  assert.equal((await h.run(["start", h.proj])).status, 0)
  assert.equal(envIn(h, "bridge-pointer.host.json"), "env_before")
  assert.equal(envIn(h, "bridge-pointer.json"), "env_before")
})

test("start: 使用中の新しい記録を、以前の記録で上書きしない", async () => {
  const h = makeHub()
  h.screens(READY)
  pointer(h, "bridge-pointer.json", "env_before", 60)
  pointer(h, "bridge-pointer.host.json", "env_now")
  assert.equal((await h.run(["start", h.proj])).status, 0)
  assert.equal(envIn(h, "bridge-pointer.host.json"), "env_now")
})

test("start: 空のセッションを省けない版では、接続先を引き継いで既定の起動に戻す", async () => {
  const h = makeHub()
  h.screens(CONNECTED)
  h.write("remote-control-error", "Error: Unknown argument: --keep-environment")
  pointer(h, "bridge-pointer.json", "env_before", 60)
  pointer(h, "bridge-pointer.host.json", "env_now")
  const r = await h.run(["start", h.proj])
  assert.equal(r.status, 0, r.err)
  assert.match(r.err, /空のセッションが作られる/)
  const made = h.calls("tmux").find((c) => c.includes("new-session"))
  assert.match(made.at(-1), /--permission-mode auto$/)
  assert.equal(envIn(h, "bridge-pointer.json"), "env_now")
})

test("start: 信頼確認では、印を Yes に移してから確定する", async () => {
  const h = makeHub()
  h.screens(TRUST_NO)
  const r = await h.run(["start", h.proj])
  assert.equal(r.status, 0, r.err)
  assert.deepEqual(keys(h), ["Down", "Enter"])
})

test("start: 配下の外・常駐ディレクトリそのもの・リンクで外へ出るフォルダは起動しない", async () => {
  const h = makeHub()
  h.screens(TRUST_NO)
  const outside = join(h.home, "git-other")
  mkdirSync(outside)
  symlinkSync(outside, join(h.root, "link"))
  for (const d of [
    outside,
    h.root,
    join(h.root, "link"),
    join(h.root, "..", "git-other"),
  ]) {
    const r = await h.run(["start", d])
    assert.equal(r.status, 1)
    assert.match(r.err, /配下ではありません/)
  }
  assert.deepEqual(h.calls("tmux"), [])
})

test("start: すぐに終了したら、画面の最後の内容を理由として伝える", async () => {
  const h = makeHub()
  const r = await h.run(["start", h.proj])
  assert.equal(r.status, 1)
  assert.match(r.err, /すぐに終了しました/)
})

test("start: シェルで claude が見つからなければ、導入時に記録した場所を使う。それもなければ失敗する", async () => {
  const h = makeHub()
  h.screens(CONNECTED)
  h.write(".bashrc", "export PATH=/usr/bin:/bin\n")
  assert.match((await h.run(["start", h.proj])).err, /claude が見つかりません/)
  h.write(
    ".config/claude-rc-hub/claude-rc-hub.env",
    `CLAUDE_RC_HUB_ROOT='${h.root}'\nCLAUDE_RC_HUB_CLAUDE='${h.bin}/claude'\n`,
  )
  assert.equal((await h.run(["start", h.proj])).status, 0)
})

test("ensure: フォルダの名前で常駐を有効にし、接続先を表示する", async () => {
  const h = makeHub()
  const dir = join(h.root, "空白 と-記号%")
  mkdirSync(dir)
  const r = await h.run(["ensure", dir], { env: { HUB_POINTER_DIR: dir } })
  assert.equal(r.status, 0, r.err)
  assert.equal(r.out, "env_new\n")
  const unit = h.calls("systemctl")[0].at(-1)
  assert.match(unit, /^claude-rc-hub@.*\\x20.*\\x2d.*\\x25\.service$/)
})

test("ensure: 終了した常駐の古い記録は使わない", async () => {
  const h = makeHub()
  mkdirSync(join(h.home, ".claude/projects/old"), { recursive: true })
  h.write(
    ".claude/projects/old/bridge-pointer.json",
    JSON.stringify({
      environmentId: "env_old",
      dir: h.proj,
      pid: process.pid,
      procStart: "1",
    }),
  )
  h.write("fail", "9")
  const r = await h.run(["ensure", h.proj])
  assert.equal(r.status, 1)
  assert.equal(r.out, "")
  assert.match(r.err, /用意できませんでした.*起動失敗/)
})

test("ensure: 一度失敗しても試し直す", async () => {
  const h = makeHub()
  h.write("fail", "1")
  const r = await h.run(["ensure", h.proj], {
    env: { HUB_POINTER_DIR: h.proj },
  })
  assert.equal(r.out, "env_new\n")
})

test("設定がなければ、常駐ディレクトリがないことを伝える", async () => {
  const h = makeHub({ config: false })
  assert.match(
    (await h.run(["ensure", h.proj])).err,
    /常駐ディレクトリがありません/,
  )
})

test("stop: 常駐に終了を伝え、後始末が終わるまで待つ", async () => {
  const h = makeHub()
  const done = join(h.home, "done")
  const p = spawn("sh", [
    "-c",
    `trap 'sleep 0.5; touch "${done}"; exit 0' TERM; echo ok; while :; do sleep 0.05; done`,
  ])
  await once(p.stdout, "data")
  h.write("pane_pid", `${p.pid}\n`)
  assert.equal((await h.run(["stop", h.proj])).status, 0)
  assert.ok(existsSync(done))
})

test("stop: 動いていなければ何もしない", async () => {
  const h = makeHub()
  assert.equal((await h.run(["stop", h.proj])).status, 0)
})
