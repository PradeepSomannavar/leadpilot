# Test location catalog

This process uses only the Python standard library and its own SQLite database. It does not access the
application database, does not need Docker and only serves immutable artifacts in `127.0.0.1`.
The catalog file for admission is exported separately and is never served over HTTP.

After building the application, create and publish the test package:

```bash
pnpm build
python3 experiments/extensions/catalog/catalog.py init \
  --db /tmp/extensions-catalog.sqlite \
  --origin http://127.0.0.1:8787
python3 experiments/extensions/catalog/catalog.py make-example \
  --output /tmp/tasks-guide.json
python3 experiments/extensions/catalog/catalog.py publish \
  --db /tmp/extensions-catalog.sqlite \
  --manifest /tmp/tasks-guide.json
python3 experiments/extensions/catalog/catalog.py export \
  --db /tmp/extensions-catalog.sqlite \
  --output /tmp/extensions-catalog-admission.json
```

Admit `/tmp/extensions-catalog-admission.json` through the application and, only during the test, start
the package server:

```bash
python3 experiments/extensions/catalog/catalog.py serve \
  --db /tmp/extensions-catalog.sqlite \
  --host 127.0.0.1 \
  --port 8787
```

End with `Ctrl-C` when finished. A new version uses another value `version`; the CLI refuses to change the
bytes of an already published identity. Each `export` creates a monotonic revision and a new file.

Focused Testing:

```bash
python3 -m unittest experiments/extensions/catalog/test_catalog.py -v
```
