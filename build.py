#!/usr/bin/env python3
"""Fills in what changes with every release: files.json (offline downloads) and the version in sw.js.
Usage: python3 build.py OUT_DIR   (copies the site there, ready to publish)"""
import hashlib, json, pathlib, shutil, sys
src, out = pathlib.Path(__file__).resolve().parent, pathlib.Path(sys.argv[1])
h = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()[:10]
shell = ['index.html', 'style.css', 'app.js', 'local.js', 'thumbs.js', 'season.js', 'extra.js', 'treks.js', 'seed.json', 'stations.json', 'credits.json', 'manifest.webmanifest',
         'lib/font.css', 'lib/leaflet.css', 'lib/leaflet.js', 'lib/gsap.min.js', 'icons/192.png', 'icons/180.png', 'icons/512.png', 'world.json', 'labels.json', 'gaz.json']
data = sorted(p.relative_to(src).as_posix() for d in ('hill', 'y', 'img', 't') for p in (src / d).iterdir())
out.mkdir(parents=True, exist_ok=True)
shutil.rmtree(out / 'ph', ignore_errors=True); shutil.copytree(src / 'ph', out / 'ph')  # encrypted private photos, fetched only by phones that hold the key
for f in shell + data + ['icons/mask.png', 'lib/leaflet-LICENSE.txt']:
    (out / f).parent.mkdir(parents=True, exist_ok=True); shutil.copyfile(src / f, out / f)
files = json.dumps([[f, h(src / f), (src / f).stat().st_size] for f in data], separators=(',', ':'))
(out / 'files.json').write_text(files)
version = hashlib.sha256((h(src / 'ph' / 'index.bin') + files + ''.join(h(src / f) for f in shell) + (src / 'sw.js').read_text()).encode()).hexdigest()[:10]
urls = ['./'] + [f for f in shell if f != 'index.html'] + ['files.json']
(out / 'sw.js').write_text((src / 'sw.js').read_text().replace('__VERSION__', version).replace('__SHELL__', json.dumps(urls)))
(out / 'robots.txt').write_text('User-agent: *\nDisallow: /\n'); (out / '.nojekyll').write_text('')
print(version, len(data), 'files', sum((src / f).stat().st_size for f in shell) // 1024, 'KB shell')
