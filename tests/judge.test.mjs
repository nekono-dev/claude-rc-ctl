import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { makeHub } from "./hub-helpers.mjs"

const judge = async (h, input = "依頼") =>
  (await h.run(["judge"], { input })).out.trim()

test("judge: すべて「いいえ」なら Sonnet、1つでも「はい」なら Opus", async () => {
  const h = makeHub()
  h.answer()
  assert.equal(await judge(h), "sonnet")
  for (const k of [
    "cause_unknown",
    "design_decision",
    "risky_area",
    "vague_goal",
  ]) {
    h.answer(k)
    assert.equal(await judge(h), "opus", k)
  }
})

test("judge: 答えがない・壊れている・項目が足りない・真偽でないときは Opus", async () => {
  const h = makeHub()
  assert.equal(await judge(h), "opus")
  for (const a of [
    "{",
    "[]",
    "{}",
    '{"structured_output":null}',
    '{"structured_output":{"cause_unknown":false}}',
    '{"structured_output":{"cause_unknown":false,"design_decision":false,"risky_area":false,"vague_goal":null}}',
  ]) {
    h.write("answer", a)
    assert.equal(await judge(h), "opus", a)
  }
})

test("judge: 依頼文は引数に出さず標準入力で渡し、固定の Sonnet を使う", async () => {
  const h = makeHub()
  h.answer()
  const text = '1行目 "引用" $HOME `x`\n2行目'
  await judge(h, text)
  assert.equal(
    readFileSync(join(h.home, "claude.stdin"), "utf8"),
    `<依頼文>${text}</依頼文>`,
  )
  const args = h.calls("claude")[0]
  assert.equal(args[args.indexOf("--model") + 1], "sonnet")
  assert.ok(!args.join(" ").includes("2行目"))
})
