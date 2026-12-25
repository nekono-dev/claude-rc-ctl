import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { installFixture, makeEnv } from "./helpers.mjs"

const setup = () => {
  const e = makeEnv()
  const f = installFixture(e)
  assert.equal(f.res.status, 0, f.res.err)
  const ctl = join(e.home, ".local", "bin", "claude-rc-hub")
  const state = join(e.home, ".local/state/claude-rc-hub-installer/state")
  return { e, ...f, ctl, state }
}

test("取得元に新しいコミットがあるとき更新すると導入先がそのコミットになる", () => {
  const { e, repo, ctl, state, dir } = setup()
  const next = repo.commit()
  const r = e.run(ctl, ["update"])
  assert.equal(r.status, 0, r.err)
  assert.equal(e.run("git", ["-C", dir, "rev-parse", "HEAD"]).out.trim(), next)
  assert.match(readFileSync(state, "utf8"), new RegExp(`COMMIT='${next}'`))
})

/** 導入が置いたもののうち、残っているもの（取得先を除く） */
const placed = (e) =>
  [
    ".local/bin/claude-rc-hub",
    ".config/systemd/user/claude-rc-hub.service",
    ".config/systemd/user/claude-rc-hub@.service",
    ".config/systemd/user/claude-rc-hub-maint.service",
    ".config/systemd/user/claude-rc-hub-maint.timer",
    ".config/systemd/user/default.target.wants/claude-rc-hub.service",
    ".config/systemd/user/default.target.wants/claude-rc-hub@x.service",
    ".local/share/systemd/timers/stamp-claude-rc-hub-maint.timer",
  ].filter((f) => existsSync(join(e.home, f)))

/** 専用の常駐・会話記録・状態の記録がある状態にする */
const used = (e) => {
  const wants = join(e.home, ".config/systemd/user/default.target.wants")
  writeFileSync(join(wants, "claude-rc-hub@x.service"), "")
  writeFileSync(join(wants, "other.service"), "")
  const timers = join(e.home, ".local/share/systemd/timers")
  mkdirSync(timers, { recursive: true })
  writeFileSync(join(timers, "stamp-claude-rc-hub-maint.timer"), "")
  mkdirSync(join(e.home, ".claude/projects/p"), { recursive: true })
  writeFileSync(join(e.home, ".claude/projects/p/s.jsonl"), "{}")
  mkdirSync(join(e.home, ".local/state/claude-rc-hub"), { recursive: true })
}

test("削除すると本体・サービス・タイマーが消え、設定と会話記録は残る", () => {
  const { e, ctl, dir } = setup()
  used(e)
  assert.equal(placed(e).length, 8)
  const r = e.run(ctl, ["uninstall"])
  assert.equal(r.status, 0, r.err)
  assert.deepEqual(placed(e), [])
  assert.ok(!existsSync(dir))
  const stop = e.calls().find((c) => c.includes("--user stop"))
  assert.match(stop, /claude-rc-hub\.service claude-rc-hub@\*\.service/)
  assert.ok(existsSync(join(e.home, ".config/claude-rc-hub")))
  assert.ok(existsSync(join(e.home, ".claude/projects/p/s.jsonl")))
  const wants = join(e.home, ".config/systemd/user/default.target.wants")
  assert.ok(existsSync(join(wants, "other.service")))
})

test("パージ付きで削除すると設定と状態の記録も消え、会話記録は残る", () => {
  const { e, ctl, state } = setup()
  used(e)
  const r = e.run(ctl, ["uninstall", "--purge"])
  assert.equal(r.status, 0, r.err)
  assert.ok(!existsSync(join(e.home, ".config/claude-rc-hub")))
  assert.ok(!existsSync(join(e.home, ".local/state/claude-rc-hub")))
  assert.ok(!existsSync(state))
  assert.ok(existsSync(join(e.home, ".claude/projects/p/s.jsonl")))
})

test("導入情報の表示で導入先・取得元・コミット・更新日時が表示される", () => {
  const { e, repo, ctl, dir } = setup()
  const r = e.run(ctl, ["status"])
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, new RegExp(`導入先:\\s+${dir}`))
  assert.match(r.out, new RegExp(`取得元:\\s+${repo.url}`))
  assert.match(r.out, new RegExp(`コミット:\\s+${repo.head()}`))
  assert.match(r.out, /参照:\s+main（branch）/)
  assert.match(r.out, /更新日時:\s+\d{4}-\d\d-\d\dT/)
})

const head = (e, dir) =>
  e.run("git", ["-C", dir, "rev-parse", "HEAD"]).out.trim()

test("ブランチ名だけを指定して更新すると導入先がそのブランチの先頭になり、以後の更新はそのブランチに追従する", () => {
  const { e, repo, ctl, state, dir } = setup()
  const onFeat = repo.branch("feat/x")
  const r = e.run(ctl, ["update", "--ref", "feat/x"])
  assert.equal(r.status, 0, r.err)
  assert.equal(head(e, dir), onFeat)
  assert.match(readFileSync(state, "utf8"), /REF='refs\/heads\/feat\/x'/)
  // 指定なしの更新は main ではなく feat/x に追従する
  repo.commit()
  repo.git("checkout", "-q", "feat/x")
  const next = repo.commit()
  repo.git("checkout", "-q", "main")
  const again = e.run(ctl, ["update"])
  assert.equal(again.status, 0, again.err)
  assert.equal(head(e, dir), next)
})

test("タグ名だけを指定して更新すると導入先がそのタグの指すコミットになる", () => {
  const { e, repo, ctl, state, dir } = setup()
  const tagged = repo.head()
  repo.tag("v1.0.0")
  repo.commit()
  const r = e.run(ctl, ["update", "--ref", "v1.0.0"])
  assert.equal(r.status, 0, r.err)
  assert.equal(head(e, dir), tagged)
  assert.match(readFileSync(state, "utf8"), /REF='refs\/tags\/v1.0.0'/)
  assert.match(e.run(ctl, ["status"]).out, /参照:\s+v1.0.0（tag）/)
  repo.commit()
  assert.equal(e.run(ctl, ["update"]).status, 0)
  assert.equal(head(e, dir), tagged)
})

test("存在しない名前や曖昧な名前を指定して更新すると導入先と導入情報を変えずに失敗する", () => {
  const { e, repo, ctl, state, dir } = setup()
  const before = [head(e, dir), readFileSync(state, "utf8")]
  const bad = e.run(ctl, ["update", "--ref", "nothing"])
  assert.equal(bad.status, 1)
  assert.match(bad.err, /ブランチもタグも存在しません: nothing/)
  repo.branch("dup")
  repo.tag("dup")
  const amb = e.run(ctl, ["update", "--ref", "dup"])
  assert.equal(amb.status, 1)
  assert.match(amb.err, /refs\/heads\/dup か refs\/tags\/dup/)
  assert.deepEqual([head(e, dir), readFileSync(state, "utf8")], before)
  // 完全名なら曖昧さを解消できる
  const ok = e.run(ctl, ["update", "--ref", "refs/tags/dup"])
  assert.equal(ok.status, 0, ok.err)
})

test("一覧の表示を指示すると取得元のブランチとタグの名前が表示される", () => {
  const { e, repo, ctl } = setup()
  repo.branch("feat/x")
  repo.tag("v1.0.0")
  const r = e.run(ctl, ["refs"])
  assert.equal(r.status, 0, r.err)
  assert.match(r.out, /^branch\tmain$/m)
  assert.match(r.out, /^branch\tfeat\/x$/m)
  assert.match(r.out, /^tag\tv1\.0\.0$/m)
})

test("昇格コマンドが失敗する環境で導入・更新・削除がすべて成功する", () => {
  const { e, repo, ctl } = setup()
  repo.commit()
  assert.equal(e.run(ctl, ["update"]).status, 0)
  assert.equal(e.run(ctl, ["uninstall", "--purge"]).status, 0)
  assert.ok(!e.calls().some((c) => c.startsWith("sudo")))
})
