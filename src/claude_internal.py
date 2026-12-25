"""Claude Code の内部仕様に頼る処理を集める。

ここで読む形式は公開された約束ではなく、Claude の更新で変わりうる。読めないときは None を返し、
呼び出し側が安全な側（止めない・外さない）に倒す。
"""

import glob
import json
import os
import shutil
from datetime import datetime, timezone

# 接続先の記録の名前。空のセッションを作らずに起動した常駐は前者を、既定の起動では後者を読み書きする
KEPT_POINTER = "bridge-pointer.host.json"
DEFAULT_POINTER = "bridge-pointer.json"

NEVER = datetime.min.replace(tzinfo=timezone.utc)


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
    path = _pointer_path(directory)
    return (_read_json(path), os.path.dirname(path)) if path else (None, None)


def _pointer_path(directory):
    """フォルダの接続先の記録のうち、今使われているもの。

    起動の仕方で名前が変わり、使われなくなった方も残るため、置き場所ごとに新しい方だけを見る。
    """
    for project in glob.glob(os.path.join(glob.escape(config_dir()), "projects", "*")):
        found = []
        for name in (KEPT_POINTER, DEFAULT_POINTER):
            try:
                found.append((os.stat(os.path.join(project, name)).st_mtime_ns, os.path.join(project, name)))
            except OSError:
                pass
        if found:
            path = max(found)[1]
            if (_read_json(path) or {}).get("dir") == directory:
                return path
    return None


def carry_pointer(directory, kept):
    """次の起動が読む名前に、接続先の記録を写す。

    写さずに起動の仕方を変えると、同じ接続先を使えず「既に動いている」と拒否される。元の記録は残す。
    """
    path = _pointer_path(directory)
    name = KEPT_POINTER if kept else DEFAULT_POINTER
    if path and os.path.basename(path) != name:
        target = os.path.join(os.path.dirname(path), name)
        shutil.copyfile(path, target + ".hub")
        os.replace(target + ".hub", target)


def environment_id(directory):
    """今動いている常駐の接続先。記録が残っていても、書いたプロセスが動いていなければ None"""
    data, _ = _pointer(directory)
    if not data:
        return None
    started = _started_at(data.get("pid"))
    if started is None or started != str(data.get("procStart")):
        return None
    return data.get("environmentId")


def last_interaction(directory):
    """最後のやり取りの時刻（UTC の datetime）。会話がまだなければ NEVER、読めなければ None。

    ファイルの更新日時は常駐を止めるだけでも変わるため、記録の中の時刻を使う。
    """
    _, project = _pointer(directory)
    if not project:
        return None
    latest = NEVER
    try:
        for path in glob.glob(os.path.join(glob.escape(project), "*.jsonl")):
            with open(path, encoding="utf-8") as f:
                for line in f:
                    row = json.loads(line) if line.strip() else {}
                    if row.get("type") in ("user", "assistant"):
                        at = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
                        latest = max(latest, at)
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return None
    return latest


def _processes():
    """プロセス番号ごとの（親の番号, 状態）"""
    found = {}
    for name in os.listdir("/proc"):
        if name.isdigit():
            try:
                with open(f"/proc/{name}/stat", encoding="utf-8", errors="replace") as f:
                    state, parent = f.read().rsplit(")", 1)[1].split()[:2]
                found[int(name)] = (int(parent), state)
            except (OSError, ValueError, IndexError):
                pass
    return found


def is_busy(directory):
    """作業中のセッションがあるか。状態が分からないセッションは、作業中とみなす"""
    pointer, _ = _pointer(directory)
    if not environment_id(directory):
        return pointer is None  # 記録があり、書いた常駐が終わっていれば、作業中のものはない
    processes = _processes()

    def running(pid):
        children = [p for p, (parent, _) in processes.items() if parent == pid]
        return processes[pid][1] == "R" or any(running(p) for p in children)

    for pid in [p for p, (parent, _) in processes.items() if parent == pointer["pid"]]:
        session = _read_json(os.path.join(config_dir(), "sessions", f"{pid}.json")) or {}
        if str(session.get("procStart")) != _started_at(pid) or session.get("status") != "idle" or running(pid):
            return True
        if _has_reminder(session.get("cwd")):
            return True
    return False


def _has_reminder(cwd):
    """時刻を待つ予定があるか。再起動すると、次に話しかけるまで実行されなくなる"""
    path = os.path.join(cwd or "", ".claude", "scheduled_tasks.json")
    if not cwd or not os.path.exists(path):
        return False
    tasks = (_read_json(path) or {}).get("tasks")
    return not isinstance(tasks, list) or bool(tasks)
