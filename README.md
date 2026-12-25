# claude-rc-ctl

複数のディレクトリで Claude Code の remote-control を常駐サービス（ユーザー単位の systemd）として動かし、登録・起動・停止・接続を単一のコマンドで管理する。

## 動作要件

| 項目        | 内容                                                 |
| ----------- | ---------------------------------------------------- |
| OS          | systemd を使う Linux                                 |
| コマンド    | `git`、`tmux`、`python3`、`systemctl`                |
| Claude Code | nvm 経由（`~/.nvm`）で `claude` が使える状態         |
| 権限        | 一般ユーザー（`sudo` は不要）                        |
| 常駐の維持  | `loginctl enable-linger <ユーザー名>` を実行しておく |

## インストール

```sh
curl -fsSL https://github.com/nekono-dev/claude-rc-ctl/releases/latest/download/install.sh | sh -s -- install
```

コマンドは `~/.local/bin/claude-rc-ctl` に配置される。`~/.local/bin` を `PATH` に含めること。

## 使い方

```sh
claude-rc-ctl add ~/work/myproj     # 登録して起動（名前は myproj）
claude-rc-ctl attach myproj         # 初回は接続して、ディレクトリの信頼確認に応答する（抜けるときは Ctrl-b d）
claude-rc-ctl attach .              # 登録名の代わりにディレクトリでも指定できる
claude-rc-ctl list                  # 一覧と状態
claude-rc-ctl self update           # 本体の更新
```

## 文書

| 文書                                   | 内容                                               |
| -------------------------------------- | -------------------------------------------------- |
| [使い方](docs/usage.md)                | 導入、全コマンド、設定、定期実行、困ったときの対処 |
| [アーキテクチャ](docs/architecture.md) | 構成、起動と保守の仕組み、設計の理由               |
| [開発](docs/development.md)            | 開発の準備、コマンド、決まりごと                   |
