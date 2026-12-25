# shellcheck shell=sh disable=SC2154

UNIT_DIR="$HOME/.config/systemd/user"
WANTS_DIR="$UNIT_DIR/default.target.wants"
UNITS='claude-rc-hub.service claude-rc-hub@.service claude-rc-hub-maint.service claude-rc-hub-maint.timer'

real_dir() { (CDPATH='' cd -P -- "$1" 2>/dev/null && pwd -P) || true; }

# 何も変更しないうちに確かめる
app_check() {
  for _c in tmux python3 systemctl systemd-escape; do
    command -v "$_c" >/dev/null 2>&1 || die "$_c が必要です。先に導入してください"
  done
  systemctl --user show-environment >/dev/null 2>&1 || die "systemctl --user が使えません（ユーザーのsystemdセッションがありません）"
  check_root
  check_old_app
  check_other_server
  find_claude
}

check_root() {
  _root=$(config_value CLAUDE_RC_HUB_ROOT)
  _trust=$(config_value CLAUDE_RC_HUB_TRUST)
  [ -n "$_root" ] || die "常駐ディレクトリを指定してください（例: --set CLAUDE_RC_HUB_ROOT=\"\$HOME/git\"）"
  case "$_root" in
    /*) ;;
    *) die "常駐ディレクトリは絶対パスで指定してください: $_root" ;;
  esac
  ROOT=$(real_dir "$_root")
  [ -n "$ROOT" ] || die "常駐ディレクトリがありません: $_root"
  [ "$ROOT" != / ] || die "/ は常駐ディレクトリにできません"
  # 同意した場所をパスで残す。あとで常駐ディレクトリを変えたとき、前の同意を使い回さないため
  if [ -z "$_trust" ] || [ "$(real_dir "$_trust")" != "$ROOT" ]; then
    die "同意が必要です。
  $ROOT と、その配下のフォルダは、選ぶだけで Claude の信頼済みになります。
  フォルダの中の設定やフック（自動で実行されるコマンド）が、確認なしで動くことがあります。
  自分で中身を把握していないフォルダを置く場所には使わないでください。
  同意するときは、次を付けて再実行してください: --set CLAUDE_RC_HUB_ROOT=\"$ROOT\" --set CLAUDE_RC_HUB_TRUST=\"$ROOT\""
  fi
  _old=$(kv_get "$CONF_FILE" CLAUDE_RC_HUB_ROOT || true)
  if [ -n "$_old" ] && [ "$_old" != "$_root" ] && [ -e "$WANTS_DIR/claude-rc-hub.service" ]; then
    die "導入したまま常駐ディレクトリは変えられません（今は $_old）。$CTL_CMD uninstall のあとに導入し直してください"
  fi
}

check_old_app() {
  if [ -e "$UNIT_DIR/claude-rc@.service" ] || [ -e "$HOME/.local/bin/claude-rc-ctl" ]; then
    die "旧版の claude-rc-ctl が導入されています。常駐が重なるため、先に claude-rc-ctl self uninstall --purge で削除してください（セッションと会話記録は残ります）"
  fi
}

# 同じフォルダの常駐は1つしかつながらない。受付が動いていれば、それがこのフォルダの常駐である
check_other_server() {
  if systemctl --user is-active claude-rc-hub.service >/dev/null 2>&1; then return 0; fi
  for _p in /proc/[0-9]*; do
    [ "$(readlink "$_p/cwd" 2>/dev/null)" = "$ROOT" ] || continue
    if tr '\0' '\n' 2>/dev/null < "$_p/cmdline" | grep -qx 'remote-control'; then
      die "$ROOT では、別の claude remote-control が動いています（プロセス番号 ${_p#/proc/}）。自動起動の設定ごと止めてから再実行してください"
    fi
  done
}

# 記録した場所が使えるうちは変えない
find_claude() {
  [ ! -x "$(config_value CLAUDE_RC_HUB_CLAUDE)" ] || return 0
  _claude=$(command -v claude) || die "claude が見つかりません。Claude Code を導入し、ログインしてから再実行してください"
  SETS="$SETS
CLAUDE_RC_HUB_CLAUDE=$_claude"
}

app_install() {
  mkdir -p "$UNIT_DIR"
  for _u in $UNITS; do
    # 取得先を既定から変えている場合に合わせる
    sed "s|%h/.local/share/claude-rc-hub/|$DIR/|" "$DIR/src/$_u" > "$UNIT_DIR/$_u"
  done
  systemctl --user daemon-reload
  # 動いている常駐は再起動しない（作業中のセッションが中断されるため）
  systemctl --user enable --now claude-rc-hub.service || die "受付を起動できません。journalctl --user -u claude-rc-hub.service で理由を確認してください"
  systemctl --user enable --now claude-rc-hub-maint.timer
  if [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
    warn "ログアウトやOSの再起動のあとも動かすには、loginctl enable-linger $(id -un) を実行してください"
  fi
}

app_uninstall() {
  if grep -q 'claude-rc-hub' /proc/self/cgroup 2>/dev/null; then
    die "常駐の中のセッションからは削除できません（途中で自分自身が止まります）。端末から実行してください"
  fi
  systemctl --user disable --now claude-rc-hub-maint.timer 2>/dev/null || true
  systemctl --user stop claude-rc-hub-maint.service claude-rc-hub.service 'claude-rc-hub@*.service' 2>/dev/null || true
  rm -f "${WANTS_DIR:?}/claude-rc-hub.service" "${WANTS_DIR:?}"/claude-rc-hub@*.service
  for _u in $UNITS; do rm -f "${UNIT_DIR:?}/${_u:?}"; done
  # systemd が残す、最後に実行した時刻の記録
  rm -f "${HOME:?}/.local/share/systemd/timers/stamp-claude-rc-hub-maint.timer"
  systemctl --user daemon-reload 2>/dev/null || true
}

# 設定・状態の記録は、共通部分が削除する
app_purge() { :; }
