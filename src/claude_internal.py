"""Claude Code の内部仕様に頼る処理を集める。

ここで読む形式は公開された約束ではなく、Claude の更新で変わりうる。読めないときは None を返し、
呼び出し側が安全な側（止めない・外さない）に倒す。
"""

import glob
import json
import os


def config_dir():
    return os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _started_at(pid):
    """プロセスの起動時刻。番号が使い回された別のプロセスと区別するために使う"""
    try:
        with open(f"/proc/{int(pid)}/stat", encoding="utf-8", errors="replace") as f:
            return f.read().rsplit(")", 1)[1].split()[19]
    except (OSError, ValueError, TypeError, IndexError):
        return None


def _pointer(directory):
    """フォルダの接続先の記録と、その置き場所を返す。

    置き場所の名前の決まり（記号の置き換え・長いパスの短縮）には頼らず、記録の中のフォルダ名で探す。
    """
    for path in glob.glob(os.path.join(glob.escape(config_dir()), "projects", "*", "bridge-pointer.json")):
        data = _read_json(path)
        if data and data.get("dir") == directory:
            return data, os.path.dirname(path)
    return None, None


def environment_id(directory):
    """今動いている常駐の接続先。記録が残っていても、書いたプロセスが動いていなければ None"""
    data, _ = _pointer(directory)
    if not data:
        return None
    started = _started_at(data.get("pid"))
    if started is None or started != str(data.get("procStart")):
        return None
    return data.get("environmentId")
