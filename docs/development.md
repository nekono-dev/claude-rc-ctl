# 開発

開発に必要な準備、コマンド、決まりごとをまとめる。仕組みと設計の理由は[アーキテクチャ](architecture.md)、作るものは[仕様書](spec.md)、現在の状況は[進捗](progress.md)を参照する。

## 準備

- Node.js、`shellcheck`、`tmux`、`python3`、systemd を使う Linux を用意する。
- リポジトリの直下で `npm ci` を実行する。
- エージェントで開発するときは、[CLAUDE.md](../CLAUDE.md) に挙げたスキルを導入する。

## コマンド

| 目的             | コマンド                                                                         |
| ---------------- | -------------------------------------------------------------------------------- |
| 全テスト         | `npm test`                                                                       |
| 1ファイルだけ    | `node --test tests/<名前>.test.mjs`                                              |
| シェルの検査     | `shellcheck -S warning <ファイル>`                                               |
| 作業の開始       | `node .branch-manage-workflow/bmw.mjs start <名前>`                              |
| インストーラ生成 | `sh installer/build-bootstrap.sh refs/heads/main <コミット> file://<リポジトリ>` |

## 構成

| パス                 | 内容                                                                     |
| -------------------- | ------------------------------------------------------------------------ |
| `src/`               | 配布物                                                                   |
| `installer/`         | 頒布用インストーラ（固有の処理は `app.conf`・`app.sh`、他は共通部分）    |
| `.github/workflows/` | CI（ブランチの push で検査、`v*` タグで Release に `install.sh` を置く） |
| `tests/`             | テスト（`helpers.mjs` は擬似コマンドと実行の補助）                       |
| `docs/`              | 文書（`branch-rule*.md` は自動生成なので編集しない）                     |

## 決まりごと

- 文書、コメント、画面に出す文は日本語で書く。README は利用者向けで、「だ・である」調にする。
- 機能の追加・修正には `tests/*.test.mjs` のテストを添える。
- シェルは `shellcheck -S warning` を通す。
- ブランチは[ブランチ運用](branch-rule_ja.md)に従う。`main` から `feature/*` を切り、PR で取り込む。
- `installer/` の共通部分は編集しない。更新は `bootstrap-ci-builder` プラグインの `scripts/sync.sh` で行う。固有の処理は `installer/app.conf`・`installer/app.sh`、頒布前の検査は `installer-check.yml` に書く。

## テスト

`tests/helpers.mjs` が、一時的なホームと、systemctl・tmux・claude などの擬似コマンドを用意する。実際の systemd と Claude のアカウントには触れない。

## 実機での確認

- 実際の systemd での確認は、検証サーバへ資材を scp して行う。生成した `install.sh` を `sh install.sh install` で導入する。
- `claude` の代わりに、引数を表示して `sleep` する擬似コマンドを `PATH` に置けば、Claude 本体なしで常駐を確認できる。
- アプリからの依頼の引き継ぎは、**人がアプリで開始したセッション**で確認する。エージェントが作ったセッションでは、クラウド側が承認を求めるため再現できない。
