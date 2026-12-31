"""Create the public source archive from an explicit list of repository files."""
from pathlib import Path
import hashlib
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = 'cockpit-hardware-monitor'
FILES = """
.gitattributes .gitignore .npmrc .github/workflows/check.yml
README.md INSTALL.md LICENSE package.json package-lock.json
Build.cmd Deploy.cmd Preflight.cmd Preview.cmd Rollback.cmd Uninstall.cmd
docs/dashboard.png docs/mobile.png docs/tablet-dark.png examples/config.example.json
docs/dashboard-en.png docs/mobile-en.png docs/tablet-dark-en.png
src/app.js src/appearance.js src/collector.py src/icons.js src/index.html src/journal.py
src/manifest.json src/i18n.js src/po.zh.js src/po.manifest.zh.js src/model.js src/styles.css
tools/admin.py tools/admin_setup.py tools/bridge.py tools/demo.py tools/manage.py
tools/preview.js tools/preview.py tools/release.py tools/source_zip.py
tests/browser.cjs tests/cockpit.cjs tests/model.mjs tests/test_local.py
""".split()


def main():
    dist = ROOT/'dist'
    dist.mkdir(exist_ok=True)
    target = dist/(NAME+'-source.zip')
    if dist.is_symlink() or target.is_symlink():
        raise ValueError('Unsafe output')
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED) as archive:
        for rel in sorted(FILES):
            path = ROOT/rel
            if path.resolve() != path or not path.is_file():
                raise ValueError('Missing or linked file: '+rel)
            data = path.read_bytes()
            if path.suffix == '.cmd':
                data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
            entry = zipfile.ZipInfo(NAME+'/'+rel)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix('.zip.sha256').write_bytes(f'{digest}  {target.name}\n'.encode())
    print(target, len(FILES), 'files', digest)


if __name__ == '__main__':
    main()

