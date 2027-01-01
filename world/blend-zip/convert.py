"""Isolated entry point: convert.py JOB, where JOB contains input.zip."""
import json
import os
from pathlib import Path
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import zipfile
import zlib

HERE = Path(__file__).resolve().parent
ARCHIVE_LIMIT = 96 * 1024**2
MEMBER_LIMIT = 512 * 1024**2
OUTPUTS = ('controls.json', 'frame.json', 'items.json', 'pick.json', 'pick.bin', 'world.png')


def plain_fields(extra):
    """Reject ZIP64 even when ZIP version fields claim a standard archive."""
    while extra:
        if len(extra) < 4:
            return False
        tag, size = struct.unpack_from('<HH', extra)
        if tag == 1 or size > len(extra) - 4:
            return False
        extra = extra[size + 4:]
    return True


def local_header(file, entry, central_offset):
    file.seek(0)
    signature, version, flags, method, crc, packed, size, n, extra = struct.unpack(
        '<4sHHH4xIIIHH', file.read(30))
    file.seek(n, 1)
    fields = file.read(extra)
    expected = (entry.CRC, entry.compress_size, entry.file_size)
    descriptor = central_offset - file.tell() - entry.compress_size
    if (signature != b'PK\x03\x04' or version >= 45 or not plain_fields(fields)
            or flags != entry.flag_bits or method != entry.compress_type):
        return False
    if not flags & 8:
        return descriptor == 0 and (crc, packed, size) == expected
    if descriptor not in (12, 16):
        return False
    file.seek(entry.compress_size, 1)
    if descriptor == 16 and file.read(4) != b'PK\x07\x08':
        return False
    return struct.unpack('<III', file.read(12)) == expected


def directory(file, size):
    # Bound central-directory work before ZipFile interprets any entries.
    file.seek(max(0, size - 65557))
    tail = file.read()
    end = tail.rfind(b'PK\x05\x06')
    if end < 0 or len(tail) - end < 22:
        raise ValueError('ZIP이 손상되었습니다.')
    disk, start, count, total, length, offset, comment = struct.unpack_from('<4H2IH', tail, end + 4)
    if (disk or start or count != 1 or total != 1 or length > 200_000
            or offset + length + 22 + comment != size or end + 22 + comment != len(tail)):
        raise ValueError('ZIP 안에 일반 .blend 원본 하나만 넣어 주세요.')
    return offset


def extract(archive, dest):
    source = archive.lstat()
    if not stat.S_ISREG(source.st_mode) or not 0 < source.st_size <= ARCHIVE_LIMIT:
        raise ValueError('ZIP 용량과 파일 형식을 확인해 주세요.')
    with archive.open('rb') as raw:
        offset = directory(raw, source.st_size)
        with zipfile.ZipFile(raw) as zipped:
            unpack(zipped, raw, dest, offset)


def unpack(zipped, raw, dest, offset):
    if len(zipped.infolist()) != 1:
        raise ValueError('ZIP 안에 .blend 원본 하나만 넣어 주세요.')
    entry, = zipped.infolist()
    name = entry.orig_filename
    if (not name.lower().endswith('.blend') or name.startswith('.')
            or entry.filename != name or any(c in '/\\:' or ord(c) < 32 for c in name)
            or entry.extract_version >= 45 or entry.flag_bits & ~0x80e or entry.header_offset != 0
            or zipped.start_dir != offset or not plain_fields(entry.extra)
            or not local_header(raw, entry, offset)
            or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)
            or entry.compress_type not in (zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED)
            or not 0 < entry.file_size <= MEMBER_LIMIT):
        raise ValueError('폴더와 암호가 없는 .blend 원본 ZIP을 선택해 주세요.')
    # Never trust a member path. A complete read also verifies the ZIP CRC.
    with zipped.open(entry) as src, dest.open('xb') as out:
        shutil.copyfileobj(src, out, 1024**2)
        if out.tell() != entry.file_size:
            raise ValueError('ZIP 압축을 끝까지 풀 수 없습니다.')


def command(python, work):
    probe = [python, '-I', '-B', '-c',
             'import json,sys; print(json.dumps([sys.prefix,sys.base_prefix]))']
    roots = json.loads(subprocess.check_output(probe, timeout=30))
    runner = [python, '-I', '-B', '-u', str(HERE / 'render.py')]
    if sys.platform == 'darwin':
        return ['/usr/bin/sandbox-exec', '-D', f'WORK={work}', '-D', f'CODE={HERE}',
                '-D', f'VENV={roots[0]}', '-D', f'BASE={roots[1]}',
                '-f', str(HERE / 'worker.sb'), *runner]
    if sys.platform == 'linux' and os.environ.get('RIRAGI_ISOLATED_CONTAINER') == '1':
        return runner
    if sys.platform != 'linux' or not shutil.which('bwrap'):
        raise RuntimeError('격리 실행 환경을 사용할 수 없습니다.')
    args = ['bwrap', '--unshare-all', '--new-session', '--die-with-parent',
            '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp']
    for prefix in ['/usr', '/lib', '/lib64', '/bin', '/etc/ld.so.cache', '/etc/fonts',
                   *dict.fromkeys(roots), str(HERE)]:
        if Path(prefix).exists():
            args.extend(['--ro-bind', prefix, prefix])
    return [*args, '--bind', str(work), str(work), '--chdir', str(work), *runner]


def convert(job):
    if job.is_symlink() or not job.is_dir():
        raise ValueError('작업 폴더를 확인해 주세요.')
    job = job.resolve(strict=True)
    if any((job / name).exists() or (job / name).is_symlink() for name in OUTPUTS):
        raise ValueError('이미 결과가 있는 작업 폴더입니다.')
    python = os.path.abspath(os.environ.get('BLEND_ZIP_PYTHON') or sys.executable)
    with tempfile.TemporaryDirectory(dir=job, prefix='.convert-') as scratch:
        work = Path(scratch)
        extract(job / 'input.zip', work / 'model.blend')
        settings = job / 'settings.json'
        options = {}
        if settings.exists():
            if settings.is_symlink() or not settings.is_file() or settings.stat().st_size > 196608:
                raise ValueError('편집 설정을 확인하세요.')
            options = json.loads(settings.read_bytes())
            write = work / 'settings.json'
            write.write_text(json.dumps(options))
        outputs = ('controls.json',) if options.get('indexOnly') else OUTPUTS
        env = {name: str(work) for name in ('HOME', 'TMPDIR', 'TMP', 'TEMP', 'XDG_CACHE_HOME')}
        env.update(PATH='/usr/bin:/bin', OPENBLAS_NUM_THREADS='1', LC_ALL='C.UTF-8')
        minutes = 145 if sys.platform == 'linux' else 30
        subprocess.run(command(python, work), cwd=work, env=env, check=True, timeout=minutes * 60)
        for name in outputs:
            entry = (work / name).lstat()
            if not stat.S_ISREG(entry.st_mode) or entry.st_nlink != 1 or not entry.st_size:
                raise ValueError('변환 결과를 확인할 수 없습니다.')
        # The PNG is the last file published to the private job folder.
        for name in outputs:
            (work / name).replace(job / name)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('python3 world/blend-zip/convert.py JOB')
    try:
        convert(Path(sys.argv[1]))
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile,
            struct.error, zlib.error, subprocess.SubprocessError) as exc:
        sys.exit(str(exc) if isinstance(exc, (ValueError, RuntimeError))
                 else '원본을 변환하지 못했습니다. ZIP과 원본 파일을 확인해 주세요.')
