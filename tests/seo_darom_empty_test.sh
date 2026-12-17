#!/bin/sh
# «Вещи даром» без единой вещи: пустой каталог скрыт от поиска (noindex) и не стоит в карте сайта, но с приглашением
# «Отдать первую вещь». Появилась одобренная вещь — страница снова открыта для поиска и вернулась в карту сайта.
#   PB=/path/to/pocketbase sh tests/seo_darom_empty_test.sh
set -eu
PB=${PB:-pocketbase}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'kill $(cat "$T/pid" 2>/dev/null) 2>/dev/null || true; rm -rf "$T"' EXIT
"$PB" superuser upsert su@test.local Passw0rd123 --dir="$T/pb_data" --migrationsDir="$ROOT/pocketbase/pb_migrations" > /dev/null 2>&1
"$PB" serve --dir="$T/pb_data" --migrationsDir="$ROOT/pocketbase/pb_migrations" --hooksDir="$ROOT/pocketbase/pb_hooks" --http=127.0.0.1:8096 > "$T/log.txt" 2>&1 & echo $! > "$T/pid"
sleep 5
python3 - <<'PY' || { echo FAILED; exit 1; }
import json, re, urllib.request as u, urllib.error
B = 'http://127.0.0.1:8096/api'
fails = []
def req(m, p, b=None, t=None):
    r = u.Request(B+p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type':'application/json', **({'Authorization':t} if t else {})})
    try:
        res = u.urlopen(r); body = res.read().decode()
        try: return res.status, json.loads(body)
        except ValueError: return res.status, body
    except urllib.error.HTTPError as e: return e.code, e.read().decode()
def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name)
    if not ok: fails.append(name)
robots = lambda h: (re.search(r'<meta name="robots" content="([^"]*)"', h) or [None, ''])[1]
def state():
    h = req('GET', '/seo/page?p=/darom')[1]; sm = req('GET', '/seo/sitemap?f=/sitemap.xml')[1]
    return h, sm
su = req('POST','/collections/_superusers/auth-with-password',{'identity':'su@test.local','password':'Passw0rd123'})[1]['token']
h, sm = state()
check('empty catalog: noindex', 'noindex' in robots(h))
check('empty catalog: an invitation to give the first thing', 'Отдать первую вещь' in h and 'станьте первым' in h)
check('empty catalog: not in the sitemap', 'https://dashabotanika.ru/darom<' not in sm and '<loc>https://dashabotanika.ru/</loc>' in sm)
ch = req('GET','/collections/characters/records')[1]['items']
req('POST','/collections/users/records',{'email':'giver@t.local','password':'secret12','passwordConfirm':'secret12','name':'Даритель','character':ch[0]['id']})
a = req('POST','/collections/users/auth-with-password',{'identity':'giver@t.local','password':'secret12'})[1]
st, l = req('POST','/collections/listings/records',{'seller':a['record']['id'],'kind':'Отдам даром','status':'active','title':'Детский велосипед','category':'Детское','city':'Москва'}, a['token'])
assert st == 200, (st, l)
# not approved yet: still nothing to show
h, sm = state()
check('a thing waiting for moderation: still noindex', 'noindex' in robots(h))
req('PATCH','/collections/listings/records/'+l['id'],{'moderation':'approved'}, su)
h, sm = state()
check('an approved thing: open for search again, the thing on the page', robots(h) == '' and 'Детский велосипед' in h and 'станьте первым' not in h)
check('an approved thing: back in the sitemap', 'https://dashabotanika.ru/darom<' in sm)
req('PATCH','/collections/listings/records/'+l['id'],{'status':'archived'}, su)
h, sm = state()
check('the last thing went to the archive: hidden again', 'noindex' in robots(h) and 'https://dashabotanika.ru/darom<' not in sm)
print('FAILED' if fails else 'ALL OK')
raise SystemExit(1 if fails else 0)
PY
