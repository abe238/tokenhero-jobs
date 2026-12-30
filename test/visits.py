# Walks through the visit question in a real browser. Build the pages first: node bin/tokenhero.mjs sync --out FOLDER. Then: python3 test/visits.py FOLDER (needs Playwright and Chrome).
import sys,re,glob,mimetypes,os
from playwright.sync_api import sync_playwright
root=sys.argv[1]
def ctx(b,w=1280,**k):
    c=b.new_context(viewport={"width":w,"height":850}); c.add_init_script("Object.defineProperty(navigator,'webdriver',{get:()=>false});"+k.get('js','')); hits=[]
    def serve(r):
        u=r.request.url
        if 'google' in u: hits.append(u); return r.fulfill(status=200,content_type='text/javascript',body='')
        p=re.sub(r'https://[^/]+/','',u).split('?')[0]; p=os.path.join(root,p); p=os.path.join(p,'index.html') if os.path.isdir(p) else p
        return r.fulfill(path=p) if os.path.isfile(p) else r.fulfill(status=404,body='')
    c.route('**/*',serve); return c,hits
U='https://jobs.tokenhero.org/'
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome")
    c,h=ctx(b); g=c.new_page(); errs=[]; g.on('pageerror',lambda e:errs.append(str(e))); g.goto(U); g.wait_for_timeout(200)
    print('asked first, nothing loaded:',g.locator('.visits').count()==1,h==[])
    g.click('.visits [value=no]'); g.reload(); g.wait_for_timeout(200); print('no is remembered:',g.locator('.visits').count()==0,h==[])
    g.click('[data-visits]'); g.click('.visits [value=yes]'); g.wait_for_timeout(200); print('changed to yes, loads once:',len(h)==1); ad=g.evaluate("JSON.stringify([...dataLayer].map(x=>[...x]).filter(x=>x[0]!='js'))"); print('ads off before counting:',ad.index('"ad_storage":"denied"')<ad.index('"config"') and '"allow_google_signals":false' in ad); g.reload(); g.wait_for_timeout(200); print('yes is remembered:',len(h)==2,g.locator('.visits').count()==0)
    g.evaluate("document.cookie='_ga=1; path=/'"); g.click('[data-visits]'); g.click('.visits [value=no]'); g.wait_for_timeout(400); print('back to no, cookies gone:',len(h)==2,'_ga' not in g.evaluate('document.cookie'),errs)
    c,h=ctx(b,js="Object.defineProperty(navigator,'globalPrivacyControl',{get:()=>true});"); g=c.new_page(); g.goto(U); g.wait_for_timeout(200); print('privacy signal, not asked, not loaded:',g.locator('.visits').count()==0,h==[],g.locator('[data-visits]').is_hidden())
    c,h=ctx(b,390); g=c.new_page(); g.goto(U); g.wait_for_timeout(200); print('phone overflow',g.evaluate('document.documentElement.scrollWidth-innerWidth'))
    c,h=ctx(b); g=c.new_page(); g.goto('https://jobs.tokenhero.org/'); g.click('.visits [value=no]'); g2=c.new_page(); g2.goto('https://tokenhero.org/'); g2.wait_for_timeout(200); print('one answer for all of tokenhero.org:',g2.locator('.visits').count()==0)
    c.clear_cookies(); g2.evaluate("localStorage.setItem('tokenhero-visits','yes')"); g2.reload(); g2.wait_for_timeout(200); print('an old stored yes is ignored, asked again:',g2.locator('.visits').count()==1,h==[])
    c,h=ctx(b); g=c.new_page(); g.goto('https://abe238.github.io/'); g.wait_for_timeout(200); print('never asked or counted at another address:',g.locator('.visits').count()==0,h==[])
