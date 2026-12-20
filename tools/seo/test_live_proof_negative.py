import sys, threading
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from http.server import BaseHTTPRequestHandler, HTTPServer
import live_proof
class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_GET(self):
        routes={"/sitemap.xml":(200,"<sitemapindex><sitemap><loc>http://127.0.0.1:PORT/c.xml</loc></sitemap></sitemapindex>"),
        "/c.xml":(200,"<urlset><url><loc>http://127.0.0.1:PORT/p</loc></url></urlset>"),
        "/robots.txt":(200,"User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n"),
        "/llms.txt":(200,"# x\n"),"/.well-known/ai-catalog.json":(200,'{"entries":[1]}'),
        "/.well-known/indexnow-key.txt":(200,"fixture-value-not-a-key")}
        st,body=routes.get(self.path,(404,"nope"))
        if self.path in ("/","/p"): st,body=200,'<script type="application/ld+json">{"@type":"Organization"}</script>'
        self.send_response(st); self.end_headers()
        self.wfile.write(body.replace("PORT",str(self.server.server_port)).encode())
srv=HTTPServer(("127.0.0.1",0),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
R={r["n"]:r for r in live_proof.run(f"http://127.0.0.1:{srv.server_port}","")}
srv.shutdown()
assert R[3]["status"]=="FAIL" and "GPTBot" in R[3]["evidence"], R[3]
assert R[6]["status"]=="FAIL", R[6]  # llms-full 404 must fail, old harness passed on llms alone
assert R[13]["status"]=="MANUAL", R[13]
print("NEGATIVE PASS: blocked-bot FAIL, missing llms-full FAIL, feeds MANUAL")
