import assert from "node:assert/strict"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { makeHub } from "./hub-helpers.mjs"

const T = "/home/x/.claude/projects/p/remote-control/t.jsonl"
const handoff = async (h, cwd, prompt, extra) => {
  const r = await h.run(["handoff"], {
    input: JSON.stringify({ cwd, prompt, transcript_path: T }),
    env: { HUB_POINTER_DIR: cwd },
    ...extra,
  })
  assert.equal(r.status, 0, r.err)
  return r.out && JSON.parse(r.out).hookSpecificOutput.additionalContext
}
const args = (steps) =>
  JSON.parse(
    steps
      .split("\n")
      .find((l) => l.startsWith("1. "))
      .replace(/^.*?: (?=\{)/, ""),
  )

test("handoff: 依頼文・モデル・接続先・会話記録を埋めた手順を渡す", async () => {
  const h = makeHub()
  h.answer()
  const dir = join(h.root, '空白 の"引用"')
  mkdirSync(dir)
  const prompt = 'READMEの"誤字"を直して\n`$HOME` と \\n はそのまま 🎍'
  const steps = await handoff(h, dir, prompt)
  const a = args(steps)
  assert.equal(a.environment_id, "env_new")
  assert.equal(a.model, "sonnet")
  assert.equal(a.title, 'READMEの"誤字"を直して')
  assert.ok(a.prompt.startsWith(prompt + "\n\n"))
  assert.ok(a.prompt.includes(T))
  assert.match(steps, /4\. mcp__claude-code-remote__archive_session/)
  assert.match(
    a.prompt,
    /「\+」で直接始められます/,
    "案内は引き継ぎ先から伝える",
  )
})

test("handoff: 常駐ディレクトリそのものと配下の外では、何も出さず何も起動しない", async () => {
  const h = makeHub()
  assert.equal(await handoff(h, h.root, "依頼"), "")
  assert.equal(await handoff(h, h.home, "依頼"), "")
  assert.deepEqual(h.calls(), [])
})

test("handoff: 長い依頼文は冒頭だけを載せ、会話記録を読ませる", async () => {
  const h = makeHub()
  h.answer()
  const steps = await handoff(h, h.proj, "あ".repeat(9000))
  assert.ok(steps.length < 5000)
  assert.match(args(steps).prompt, /全文は会話記録/)
})

test("handoff: 常駐を用意できなければ理由を渡し、作成もアーカイブもさせない", async () => {
  const h = makeHub()
  h.write("fail", "9")
  const steps = await handoff(h, h.proj, "依頼")
  assert.match(steps, /準備に失敗した.*起動失敗/s)
  assert.doesNotMatch(steps, /mcp__/)
})

test("handoff: 入力や設定が壊れていても、依頼に取り組ませない", async () => {
  const h = makeHub({ config: false })
  assert.match(
    await handoff(h, h.proj, "依頼"),
    /準備に失敗した.*常駐ディレクトリがありません/s,
  )
  const r = await h.run(["handoff"], { input: "{" })
  assert.match(r.out, /準備に失敗した/)
})

test("handoff: 外した常駐の案内は、成功した引き継ぎで一度だけ伝える", async () => {
  const h = makeHub()
  h.answer()
  mkdirSync(join(h.home, ".local/state/claude-rc-hub"), { recursive: true })
  h.write(".local/state/claude-rc-hub/expired", "skyshare\n")
  h.write("fail", "9")
  assert.match(await handoff(h, h.proj, "依頼"), /準備に失敗した/)
  h.write("fail", "0")
  assert.match(
    args(await handoff(h, h.proj, "依頼")).prompt,
    /「skyshare」は30日間使われていないため/,
  )
  assert.doesNotMatch(args(await handoff(h, h.proj, "依頼")).prompt, /skyshare/)
})
