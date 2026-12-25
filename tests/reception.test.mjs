import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { HUB, TRUST_NO, makeHub } from "./hub-helpers.mjs"

test("reception: 常駐ディレクトリで、フックの設定を渡して起動する", async () => {
  const h = makeHub()
  h.screens(TRUST_NO)
  const r = await h.run(["reception", "start"])
  assert.equal(r.status, 0, r.err)
  const made = h.calls("tmux").find((c) => c.includes("new-session"))
  assert.equal(made[made.indexOf("-c") + 1], h.root)
  const path = made.at(-1).match(/--settings (\S+)$/)[1]
  const hook = JSON.parse(readFileSync(path, "utf8")).hooks.UserPromptSubmit[0]
    .hooks[0]
  assert.equal(hook.command, `${HUB} handoff`)
  assert.ok(
    !existsSync(join(h.home, ".claude/settings.json")),
    "利用者全体の設定には書かない",
  )
})

test("start: 専用の常駐にはフックの設定を渡さない", async () => {
  const h = makeHub()
  h.screens(TRUST_NO)
  await h.run(["start", h.proj])
  assert.doesNotMatch(
    h
      .calls("tmux")
      .find((c) => c.includes("new-session"))
      .at(-1),
    /--settings/,
  )
})

test("reception: 不明な操作と、設定がないときは失敗する", async () => {
  assert.equal((await makeHub().run(["reception", "x"])).status, 1)
  assert.equal(
    (await makeHub({ config: false }).run(["reception", "start"])).status,
    1,
  )
})
