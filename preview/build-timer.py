# 業務カウントダウンのプレビュー（1ファイル）を作る: python3 preview/build-timer.py
import os, re
HERE = os.path.dirname(os.path.abspath(__file__))
X = os.path.join(HERE, "..")
r = lambda *p: open(os.path.join(*p), encoding="utf-8").read()
html = r(X, "timer.html")
body = re.search(r"<body>([\s\S]*?)<script", html).group(1)
demo_bar = """<div class="demo-bar">プレビュー（架空のデータ・ブラウザ内だけで動きます）<button id="demoReset" class="link">最初に戻す</button></div>
<div class="demo-bar demo-tools"><span>デモ：</span><button id="demoMeet">2分後に会議を入れる</button><button id="demoAdv">時刻を5分進める</button><span id="demoClock"></span></div>
<pre id="demoCopy" class="demo-copy" hidden></pre>"""
out = f"""<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>業務カウントダウン プレビュー</title>
<style>{r(X, "style.css")}
{r(X, "timer.css")}
.demo-tools {{ gap: 6px; align-items: center; justify-content: flex-start; padding-top: 4px; }}
.demo-tools button {{ font-size: 12px; padding: 3px 8px; }}
.demo-bar {{ font-size: 12px; color: var(--muted); padding: 8px 12px 0; max-width: 480px; margin: 0 auto; display: flex; justify-content: space-between; }}
.demo-copy {{ max-width: 456px; margin: 0 auto 16px; padding: 10px 12px; background: var(--surface); border-radius: 8px; font-size: 12px; white-space: pre-wrap; }}
</style></head><body>
{demo_bar}
{body}
<script>{r(X, "timer-core.js")}</script>
<script>{r(HERE, "timer-demo-env.js")}</script>
<script>{r(X, "offscreen.js")}</script>
<script>{r(X, "timer.js")}</script>
<script>{r(HERE, "timer-demo-tools.js")}</script>
</body></html>
"""
open(os.path.join(HERE, "timer-preview.html"), "w", encoding="utf-8").write(out)
print("preview/timer-preview.html")
