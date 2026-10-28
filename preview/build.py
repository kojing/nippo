import re
import os
X=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..") + "/"
HERE=os.path.dirname(os.path.abspath(__file__)) + "/"
r=lambda p: open(p,encoding="utf-8").read()
src=r(HERE+"preview-src.html")
body=lambda f: re.search(r"<body>([\s\S]*?)<script", r(X+f)).group(1)
rep={"/*APPCSS*/":r(X+"app.css"),"/*OPTCSS*/":r(X+"options.css"),"<!--APPBODY-->":body("app.html"),"<!--OPTBODY-->":body("options.html"),
"/*CORE*/":r(X+"core.js"),"/*ADAPTER*/":r(X+"nippo-adapter.js"),"/*CONFLUENCE*/":r(X+"confluence.js"),"/*SYNC*/":r(X+"sync.js"),"/*DEMOENV*/":r(HERE+"demo-env.js"),"/*APP*/":r(X+"app.js"),"/*OPTIONS*/":r(X+"options.js")}
for k,v in rep.items():
    assert k in src
    src=src.replace(k,v)
open(HERE+"preview.html","w",encoding="utf-8").write(src)
