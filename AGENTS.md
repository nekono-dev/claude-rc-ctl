# 開発ガイド

- 言語は日本語（コメント・ドキュメント・エラーメッセージ）。README は利用者向けで、「だ・である」調。
- 仕様書は作らない。依頼に沿って直接実装し、動作はテストで確かめる。
- 構成や仕組みを変えたら `docs/architecture.md`、利用者から見える動作を変えたら `docs/usage.md` も直す。
- ブランチ運用は `docs/branch-rule_ja.md` に従う（oneflow: `main` から `feature/*` を切り、PR で `main` に取り込む）。
- 機能の追加・修正には、`tests/*.test.mjs` にテストを追加する。
- テストは `npm test`（`node --test`）。systemctl・tmux 等は `tests/helpers.mjs` の擬似コマンドで置き換えるため、実機の systemd は変更されない。
- シェルは `shellcheck -S warning` を通す。
- インストーラ（`installer/`・`release-installer.yml`）は `bootstrap-ci-builder` プラグイン（`nekono-dev` マーケットプレイス）の方式に従う。共通部分は編集せず、更新はプラグインの `scripts/sync.sh` で上書きする。固有処理は `installer/app.conf`・`installer/app.sh`、頒布前の検査は `installer-check.yml` に書く。

# 構成

| パス                 | 内容                                                                        |
| -------------------- | --------------------------------------------------------------------------- |
| `src/`               | 配布物（コマンド・起動ラッパー・systemd テンプレートユニット）              |
| `installer/`         | 頒布用インストーラ（固有処理は `app.conf`・`app.sh`、他は共通部分）         |
| `.github/workflows/` | CI（ブランチ push でアーティファクト、`v*` タグで Release に `install.sh`） |
| `docs/`              | アーキテクチャ・使い方・ブランチ運用（`branch-rule*.md` は自動生成）        |
| `tests/`             | テスト（`helpers.mjs` は擬似コマンドと実行補助）                            |

# 実機検証

- 実 systemd での確認は検証サーバへ資材を scp して行う。インストーラは `sh installer/build-bootstrap.sh refs/heads/main <コミット> file://<リポジトリ>` で生成し、`sh install.sh install` で導入する。
- `claude` の代わりに、引数を表示して `sleep` する擬似コマンドを `PATH` 上に置けば、`claude` 本体なしで常駐の動作を確認できる。
