# 振り返りページのプレビューを作る: python3 preview/build-report.py
import os
HERE = os.path.dirname(os.path.abspath(__file__))
X = os.path.join(HERE, "..")
r = lambda *p: open(os.path.join(*p), encoding="utf-8").read()
out = f"""<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>時間の使い方 プレビュー</title>
<style>body{{margin:0;padding:20px;background:#fff}} .note{{font:12px system-ui,sans-serif;color:#5e6c84;margin:0 0 14px}}</style></head><body>
<p class="note">プレビュー：架空の約3か月分のデータです。実際はConfluenceページのHTMLマクロに confluence/timer-report.html を貼ります。</p>
<script>{r(HERE, "report-demo-source.js")}</script>
{r(X, "confluence", "timer-report.html")}
</body></html>
"""
open(os.path.join(HERE, "report-preview.html"), "w", encoding="utf-8").write(out)
print("preview/report-preview.html")
