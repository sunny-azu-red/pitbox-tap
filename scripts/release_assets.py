#!/usr/bin/env python3
"""Collect the files and notes for a tagged GitHub Release.

Usage: release_assets.py <tag> <probe-apk> <signed|debug> <out-dir>

Writes into <out-dir>/files/ the JLC upload files from the committed
fabrication/ (CI has already checked they match a fresh build), the whole
fabrication/ folder as one zip, the probe APK and SHA256SUMS, and writes the
release notes to <out-dir>/notes.md. Everything is named with the tag, so
files from different releases can't be mixed up in a download folder.

The notes end with the commits since the previous v* tag, so the run needs
the whole history (CI checks out with fetch-depth: 0). GitHub's generated
notes list pull requests only, and changes go straight to master.
"""
import hashlib
import os
import re
import subprocess
import sys
import zipfile

NAME = "pitbox-tap"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAB = os.path.join(ROOT, "fabrication")
REPO_URL = "https://github.com/sunny-azu-red/pitbox-tap"


def board_rev():
    """The board revision from the header comment of index.circuit.tsx."""
    with open(os.path.join(ROOT, "index.circuit.tsx")) as f:
        head = f.read(400)
    m = re.search(r"\brev (\d+)\b", head)
    if not m:
        sys.exit("release_assets: no 'rev N' in the header of index.circuit.tsx")
    return m.group(1)


def git(*args):
    return subprocess.run(["git", "-C", ROOT, *args], capture_output=True, text=True)


def changes(tag, sha):
    """The commits since the previous v* tag, up to HEAD (the tagged commit in CI)."""
    if git("rev-parse", "--is-shallow-repository").stdout.strip() == "true":
        sys.exit("release_assets: shallow clone; the notes need the whole history (fetch-depth: 0)")
    prev = git("describe", "--tags", "--abbrev=0", "--match", "v*", "HEAD^")
    if prev.returncode != 0:
        return ("## Changes\n\n"
                f"The first tagged release: everything up to {sha} "
                f"([history]({REPO_URL}/commits/{tag})).\n")
    prev = prev.stdout.strip()
    log = git("log", "--no-merges", "--reverse", "--format=- %s (%h)", f"{prev}..HEAD")
    if log.returncode != 0:
        sys.exit(f"release_assets: git log {prev}..HEAD failed: {log.stderr.strip()}")
    lines = log.stdout.strip() or f"No commits since {prev}."
    return (f"## Changes since {prev}\n\n{lines}\n\n"
            f"Full diff: [{prev}...{tag}]({REPO_URL}/compare/{prev}...{tag})\n")


def copy(src, dst):
    with open(src, "rb") as i, open(dst, "wb") as o:
        o.write(i.read())


def main():
    if len(sys.argv) != 5 or sys.argv[3] not in ("signed", "debug"):
        sys.exit(__doc__)
    tag, apk, kind, out = sys.argv[1:]
    if not re.fullmatch(r"v[0-9A-Za-z.\-]+", tag):
        sys.exit(f"release_assets: tag {tag!r} isn't v<version>")
    files = os.path.join(out, "files")
    os.makedirs(files, exist_ok=True)
    rev = board_rev()
    sha = subprocess.run(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"],
                         capture_output=True, text=True, check=True).stdout.strip()
    log = changes(tag, sha)

    # The three files JLC asks for, and the parts to check by eye.
    jlc = {
        f"{NAME}-gerbers.zip": f"{NAME}-{tag}-gerbers.zip",
        f"{NAME}-bom-jlcpcb.csv": f"{NAME}-{tag}-bom-jlcpcb.csv",
        f"{NAME}-cpl-jlcpcb.csv": f"{NAME}-{tag}-cpl-jlcpcb.csv",
        "JLC-ROTATION-CHECK.txt": f"{NAME}-{tag}-JLC-ROTATION-CHECK.txt",
    }
    for src, dst in jlc.items():
        path = os.path.join(FAB, src)
        if not os.path.isfile(path):
            sys.exit(f"release_assets: fabrication/{src} is missing; run npm run fab")
        copy(path, os.path.join(files, dst))

    # The whole fabrication/ folder, under a folder named for the release.
    fab_zip = f"{NAME}-{tag}-fabrication.zip"
    with zipfile.ZipFile(os.path.join(files, fab_zip), "w", zipfile.ZIP_DEFLATED) as z:
        for d, _, names in sorted(os.walk(FAB)):
            for n in sorted(names):
                if n.startswith("."):
                    continue
                p = os.path.join(d, n)
                z.write(p, os.path.join(f"{NAME}-{tag}-fabrication", os.path.relpath(p, FAB)))

    apk_name = f"{NAME}-probe-{tag}.apk" if kind == "signed" else f"{NAME}-probe-{tag}-debug.apk"
    copy(apk, os.path.join(files, apk_name))

    with open(os.path.join(files, "SHA256SUMS"), "w") as s:
        for n in sorted(os.listdir(files)):
            if n != "SHA256SUMS":
                with open(os.path.join(files, n), "rb") as f:
                    s.write(f"{hashlib.sha256(f.read()).hexdigest()}  {n}\n")

    checklist = f"{REPO_URL}/blob/{tag}/docs/JLC-ORDER-CHECKLIST.md"
    if kind == "signed":
        probe = (f"`{apk_name}` is signed with the project's release key, so it installs over "
                 "any earlier release in place and keeps the app's logs. It doesn't install over "
                 "a copy built on your own machine (a different key): uninstall that one first.")
    else:
        probe = (f"`{apk_name}` is signed with a one-off CI key, because no release key is set "
                 "up (see the README, \"Releases\"). It doesn't install over any other copy: "
                 "share the logs you want to keep, then uninstall the old copy first.")
    notes = f"""## Board rev {rev}

The JLCPCB files for board rev {rev}, as committed at {sha}. CI checked that they match a fresh build of the design and that every gate passes.

To order, follow [JLC-ORDER-CHECKLIST.md]({checklist}):
1. Upload `{jlc[NAME + '-gerbers.zip']}`.
2. For assembly, upload `{jlc[NAME + '-bom-jlcpcb.csv']}` and `{jlc[NAME + '-cpl-jlcpcb.csv']}`.
3. Before paying, check every part in `{jlc['JLC-ROTATION-CHECK.txt']}` by eye in JLC's preview.

`{fab_zip}` holds the whole `fabrication/` folder: these files, the circuit JSON and the previews.

## Probe app

{probe}

`SHA256SUMS` lists the checksums of every file.

{log}"""
    with open(os.path.join(out, "notes.md"), "w") as f:
        f.write(notes)
    print(f"board rev {rev}; {len(os.listdir(files))} files in {files}")


if __name__ == "__main__":
    main()
