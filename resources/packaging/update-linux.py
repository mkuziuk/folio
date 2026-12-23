#!/usr/bin/python3 -I
"""Replace the system archive installation after an interactive admin grant."""

import ctypes
import fcntl
import filecmp
import hashlib
import os
from pathlib import Path
import pwd
import re
import shutil
import stat
import sys
import tarfile
import tempfile

TARGET = Path('/opt/rillo-reader')
MARKER = '.rillo-install'
PROTECTED = {'chrome-sandbox': 0o4755, 'update.py': 0o755, 'uninstall.sh': 0o755}
EXECUTABLES = {'Rillo', 'chrome_crashpad_handler'}
REQUIRED = {'resources/app.asar', 'resources/Rillo.png', 'app.rillo.reader.desktop',
            *EXECUTABLES, *PROTECTED}


def require(condition, message='Invalid Rillo archive.'):
    if not condition:
        raise ValueError(message)


def snapshot(source, digest, output):
    # Open the user's file with their privileges. Only the private copy is
    # ever unpacked, even if the original changes after the download check.
    uid = int(os.environ.get('PKEXEC_UID') or os.environ.get('SUDO_UID') or 0)
    require(uid > 0 and source.is_absolute() and re.fullmatch('[a-f0-9]{64}', digest))
    os.setgroups([])
    os.setegid(pwd.getpwuid(uid).pw_gid)
    os.seteuid(uid)
    try:
        fd = os.open(source, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    finally:
        os.seteuid(0)
        os.setegid(0)
    with os.fdopen(fd, 'rb') as original:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and 0 < info.st_size <= 768 << 20)
        remaining = info.st_size
        checksum = hashlib.sha256()
        while remaining:
            chunk = original.read(min(remaining, 1 << 20))
            require(chunk)
            output.write(chunk)
            checksum.update(chunk)
            remaining -= len(chunk)
        require(checksum.hexdigest() == digest, 'The downloaded archive changed.')
    output.seek(0)


def unpack(file):
    # Run as nobody inside a private staging directory. Never restore owners,
    # links or modes from the tarball, and never execute its installer.
    hashes = {}
    manifest = None
    remaining = 2 << 30
    with tarfile.open(fileobj=file, mode='r|gz') as archive:
        for entry in archive:
            if entry.isdir():
                continue
            prefix, _, name = entry.name.partition('/')
            require(prefix == 'Rillo' and re.fullmatch('[a-zA-Z0-9._+ /-]+', name))
            require(all(part not in ('', '.', '..') for part in name.split('/')))
            require(entry.isreg() and not entry.sparse and 0 <= entry.size <= remaining)
            require(name != MARKER and name not in hashes and len(hashes) < 10000)
            remaining -= entry.size
            with archive.extractfile(entry) as data:
                if name == 'install.sh':
                    require(manifest is None and entry.size < 2 << 20)
                    text = data.read().decode('ascii')
                    manifest = text.partition("<<'RILLO_FILES'\n")[2].partition('\nRILLO_FILES\n')[0]
                    continue
                path = Path(name)
                path.parent.mkdir(parents=True, exist_ok=True)
                checksum = hashlib.sha256()
                with path.open('xb') as out:
                    while chunk := data.read(1 << 20):
                        out.write(chunk)
                        checksum.update(chunk)
                hashes[name] = checksum.hexdigest()
    require(REQUIRED <= hashes.keys())
    require(manifest == '\n'.join(hashes[name] + '  ' + name for name in sorted(hashes)))


def stage(file, folder):
    user = pwd.getpwnam('nobody')
    require(user.pw_uid != 0)
    folder.mkdir()
    pid = os.fork()
    if pid == 0:
        try:
            os.chdir(folder)
            os.chown('.', user.pw_uid, user.pw_gid)
            os.setgid(user.pw_gid)
            os.setuid(user.pw_uid)
            unpack(file)
        except Exception as error:
            print(error, file=sys.stderr, flush=True)
            os._exit(1)
        os._exit(0)
    require(os.waitpid(pid, 0)[1] == 0)
    for base, dirs, files in os.walk(folder):
        os.chown(base, 0, 0)
        os.chmod(base, 0o755)
        for name in dirs:
            require(stat.S_ISDIR((Path(base) / name).lstat().st_mode))
        for name in files:
            path = Path(base) / name
            info = path.lstat()
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
            os.chown(path, 0, 0)
            os.chmod(path, 0o755 if path.parent == folder and name in EXECUTABLES else 0o644)

    # A caller-supplied digest protects against a race, but cannot authorize a
    # new setuid program or privileged script. Keep the trusted local copies.
    for name, mode in PROTECTED.items():
        trusted = TARGET / name
        info = trusted.lstat()
        require(info.st_uid == info.st_gid == 0 and info.st_mode == stat.S_IFREG | mode)
        if name == 'chrome-sandbox':
            if not filecmp.cmp(folder / name, trusted, shallow=False):
                sys.exit(3)
        shutil.copyfile(trusted, folder / name)
        os.chmod(folder / name, mode)
    shutil.copyfile(TARGET / MARKER, folder / MARKER)
    os.chmod(folder / MARKER, 0o644)


def install(source, digest):
    require(os.geteuid() == 0, 'Administrator approval is required.')
    os.umask(0o077)
    lock = os.open(TARGET, os.O_DIRECTORY | os.O_NOFOLLOW)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    current = os.fstat(lock)
    require(current.st_uid == current.st_gid == 0 and stat.S_IMODE(current.st_mode) == 0o755)
    marker = TARGET / MARKER
    info = marker.lstat()
    require(info.st_uid == info.st_gid == 0 and info.st_mode == stat.S_IFREG | 0o644)
    require(marker.read_text() == 'app.rillo.reader\n')
    work = Path(tempfile.mkdtemp(dir=TARGET.parent, prefix='.rillo-update-'))
    try:
        folder = work / 'next'
        with tempfile.TemporaryFile(dir=work) as file:
            snapshot(source, digest, file)
            stage(file, folder)
        require(os.path.samestat(current, TARGET.lstat()), 'The installation changed during the update.')
        # renameat2(RENAME_EXCHANGE) leaves the running installation untouched
        # on any failure. The old tree becomes private before cleanup.
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.renameat2(-100, os.fsencode(folder), -100, os.fsencode(TARGET), 2) != 0:
            raise OSError(ctypes.get_errno(), 'Unable to replace the installed reader.')
    finally:
        shutil.rmtree(work, ignore_errors=True)
        os.close(lock)


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 3)
        install(Path(sys.argv[1]), sys.argv[2])
    except ValueError as error:
        print(error, file=sys.stderr)
        sys.exit(2)
    except Exception as error:
        sys.exit(str(error))
