"""Package only extension files; never ship server code, secrets or customer data."""
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'extension/manifest.json').read_text())['version']
target = root / 'output' / f'sarkhatti-{version}.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for name in ('manifest.json', 'content.js', 'background.js', 'options.html', 'options.js', 'options.css', 'fonts/Vazirmatn-Regular.woff2', 'fonts/OFL.txt'):
        archive.write(root / 'extension' / name, name)
print(target)
