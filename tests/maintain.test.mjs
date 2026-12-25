import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  lutimesSync,
} from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { CONNECTED, makeHub } from "./hub-helpers.mjs"

const DAY = 86400e3
const ago = (days) => new Date(Date.now() - days * DAY)
const started = (pid) =>
  readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ")[19]
const procs = []
// 子が残るとテストが終わらず CPU も使い続けるため、まとまりごと止める
after(() => procs.forEach((p) => process.kill(-p.pid, "SIGKILL")))

/** 常駐ディレクトリに、本物のプロセスを常駐とするフォルダを作る */
async function setup() {
  const h = makeHub()
  h.write("version", "1.0.0 (Claude Code)\n")
  const wants = join(h.home, ".config/systemd/user/default.target.wants")
  mkdirSync(wants, { recursive: true })
  mkdirSync(join(h.home, ".claude/sessions"), { recursive: true })
  /** last: 最後のやり取り（null は会話なし）、enabled: 常駐にした日、status: セッションの状態 */
  const add = async (
    name,
    {
      last = ago(1),
      enabled = ago(90),
      status = "idle",
      script = "sleep 60",
    } = {},
  ) => {
    const dir = join(h.root, name)
    mkdirSync(dir, { recursive: true })
    const unit = `claude-rc-hub@${spawnSync("systemd-escape", ["--path", dir], { encoding: "utf8" }).stdout.trim()}.service`
    symlinkSync("/x", join(wants, unit))
    lutimesSync(join(wants, unit), enabled, enabled)
    // 常駐（親）と、その子のセッション
    const p = spawn("sh", ["-c", `sh -c '${script}; :' & echo $!; wait`], {
      detached: true,
    })
    procs.push(p)
    const child = Number(String((await once(p.stdout, "data"))[0]))
    const project = join(h.home, ".claude/projects", `p-${name}`)
    mkdirSync(project, { recursive: true })
    writeFileSync(
      join(project, "bridge-pointer.json"),
      JSON.stringify({
        environmentId: `env_${name}`,
        dir,
        pid: p.pid,
        procStart: started(p.pid),
      }),
    )
    if (last) {
      const rows = [
        { type: "user", timestamp: ago(200) },
        { type: "assistant", timestamp: last },
        { type: "last-prompt" },
      ]
      writeFileSync(
        join(project, "s.jsonl"),
        rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
      )
    }
    if (status)
      writeFileSync(
        join(h.home, `.claude/sessions/${child}.json`),
        JSON.stringify({ procStart: started(child), status, cwd: dir }),
      )
    // 起動したときの版を記録させる
    h.screens(CONNECTED)
    assert.equal((await h.run(["start", dir])).status, 0)
    return { dir, unit, project, child }
  }
  const did = (verb) =>
    h
      .calls("systemctl")
      .filter((c) => c.includes(verb))
      .map((c) => c.at(-1))
  const expired = () => did("disable")
  return { h, add, expired, restarted: () => did("restart") }
}
const noUpdate = (h) => h.write("update-fails", "")

test("maintain: 30日より前から使われていないフォルダだけを外し、次の案内に残す", async () => {
  const { h, add, expired } = await setup()
  await add("a29", { last: ago(29) })
  const old = await add("a31 空白", { last: ago(31) })
  const r = await h.run(["maintain"])
  assert.equal(r.status, 0, r.err)
  assert.deepEqual(expired(), [old.unit])
  assert.equal(
    readFileSync(join(h.home, ".local/state/claude-rc-hub/expired"), "utf8"),
    "a31 空白\n",
  )
})

test("maintain: 会話記録のファイルの日時だけが新しくても、古いとみなす", async () => {
  const { h, add, expired } = await setup()
  const x = await add("x", { last: ago(31) })
  utimesSync(join(x.project, "s.jsonl"), new Date(), new Date())
  await h.run(["maintain"])
  assert.deepEqual(expired(), [x.unit])
})

test("maintain: 会話がないフォルダは、常駐にした日から数える。常駐に戻したばかりのフォルダは外さない", async () => {
  const { h, add, expired } = await setup()
  await add("new", { last: null, enabled: ago(3) })
  await add("back", { last: ago(100), enabled: ago(3) })
  const unused = await add("unused", { last: null, enabled: ago(31) })
  await h.run(["maintain"])
  assert.deepEqual(expired(), [unused.unit])
})

test("maintain: 会話記録や接続先の記録を読めない・作業中のフォルダは外さない", async () => {
  const { h, add, expired } = await setup()
  const broken = await add("broken", { last: ago(31) })
  appendFileSync(join(broken.project, "s.jsonl"), "{壊れた行\n")
  const lost = await add("lost", { last: ago(31) })
  writeFileSync(join(lost.project, "bridge-pointer.json"), "{")
  await add("busy", { last: ago(31), status: "busy" })
  await h.run(["maintain"])
  assert.deepEqual(expired(), [])
})

test("maintain: 更新後、作業中のセッションがない古い版の常駐だけを再起動する", async () => {
  const { h, add, restarted } = await setup()
  const idle = await add("idle")
  await add("busy", { status: "busy" })
  await add("unknown", { status: null })
  await add("cpu", { script: "while :; do :; done" })
  const reminder = await add("reminder")
  mkdirSync(join(reminder.dir, ".claude"))
  writeFileSync(
    join(reminder.dir, ".claude/scheduled_tasks.json"),
    '{"tasks":[{}]}',
  )
  const r = await h.run(["maintain"])
  assert.equal(r.status, 0, r.err)
  assert.deepEqual(restarted(), [idle.unit])
  assert.equal(r.out.match(/次回に見送る/g).length, 4)
  assert.match(r.out, /1\.0\.0 \(Claude Code\) → 2\.0\.0/)
})

test("maintain: 版が変わらなければ再起動しない。更新に失敗しても、ほかの保守は続ける", async () => {
  const { h, add, expired, restarted } = await setup()
  noUpdate(h)
  await add("idle")
  const old = await add("old", { last: ago(31) })
  const r = await h.run(["maintain"])
  assert.equal(r.status, 1)
  assert.match(r.err, /更新できませんでした/)
  assert.deepEqual(restarted(), [])
  assert.deepEqual(expired(), [old.unit])
})

test("maintain: 1件の失敗で、ほかの常駐の保守を止めない", async () => {
  const { h, add, restarted } = await setup()
  const a = await add("a")
  const b = await add("b")
  const r = await h.run(["maintain"], { env: { STUB_FAIL_UNIT: a.unit } })
  assert.equal(r.status, 1)
  assert.match(r.err, /\/a: 再起動できません: 操作失敗/)
  assert.deepEqual(restarted(), [a.unit, b.unit])
})
