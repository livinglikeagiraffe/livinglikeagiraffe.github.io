"""Run with python3 -B world/blend-zip/test_convert.py.

Set BLEND_ZIP_PYTHON to the isolated Python with bpy to include the rendering test.
"""
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import convert


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.work = Path(temporary.name)
        self.input = self.work / 'input.zip'
        self.output = self.work / 'model.blend'

    def archive(self, name='원본.blend', data=b'payload', method=zipfile.ZIP_STORED):
        with zipfile.ZipFile(self.input, 'w', compression=method) as z:
            z.writestr(name, data)

    def rejected(self):
        with self.assertRaises((ValueError, zipfile.BadZipFile)), patch('convert.command') as worker:
            convert.convert(self.work)
        worker.assert_not_called()
        self.assertEqual(list(self.work.iterdir()), [self.input])

    def test_preserves_source_never_uses_the_entry_path(self):
        self.archive(method=zipfile.ZIP_DEFLATED)
        original = self.input.read_bytes()
        convert.extract(self.input, self.output)
        self.assertEqual(self.output.read_bytes(), b'payload')
        self.assertEqual(self.input.read_bytes(), original)
        self.assertEqual(set(self.work.iterdir()), {self.input, self.output})

    def test_one_normal_top_level_blend_only(self):
        for name in ['../escape.blend', '/absolute.blend', 'inner/a.blend', 'inner\\a.blend',
                     'C:demo.blend', '.hidden.blend', 'a.blend.py', 'demo.txt']:
            with self.subTest(name=name):
                self.archive(name)
                self.rejected()
        link = zipfile.ZipInfo('alias.blend')
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.archive(link)
        self.rejected()
        self.archive()
        with zipfile.ZipFile(self.input, 'a') as z:
            z.writestr('also.blend', 'second')
        self.rejected()

    def test_corruption_and_limits(self):
        self.archive('scene.blend')
        original = self.input.read_bytes()
        for content in [b'', original[:-1], original.replace(b'payload', b'PAYLOAD'),
                        b'prefix' + original, original + b'data']:
            self.input.write_bytes(content)
            self.rejected()
        self.input.write_bytes(original)
        with patch.object(convert, 'MEMBER_LIMIT', 6):
            self.rejected()
        with patch.object(convert, 'ARCHIVE_LIMIT', len(original) - 1):
            self.rejected()

    def test_disallow_zip64_and_untrusted_headers(self):
        with zipfile.ZipFile(self.input, 'w') as z:
            with z.open('a.blend', 'w', force_zip64=True) as member:
                member.write(b'contents')
        self.rejected()
        self.archive('a.blend')
        original = self.input.read_bytes()
        central = original.index(b'PK\x01\x02')
        for offset in [4, 6, 8, 14, 18, 22, 30, central + 8, central + 16]:
            with self.subTest(offset=offset):
                damaged = bytearray(original)
                damaged[offset] ^= 0x40
                self.input.write_bytes(damaged)
                self.rejected()

    def test_refuses_input_link_and_existing_results(self):
        (self.work / 'other').write_text('source')
        self.input.symlink_to('other')
        with self.assertRaises(ValueError):
            convert.convert(self.work)
        self.input.unlink()
        self.archive()
        world = self.work / 'world.png'
        world.write_bytes(b'published')
        with self.assertRaises(ValueError):
            convert.convert(self.work)
        self.assertEqual(world.read_bytes(), b'published')

    def test_worker_requires_isolation(self):
        with patch('convert.sys.platform', 'linux'), patch('convert.shutil.which', return_value=None):
            with patch.dict(os.environ, RIRAGI_ISOLATED_CONTAINER='0'):
                with self.assertRaises(RuntimeError):
                    convert.command(sys.executable, self.work)
            with patch.dict(os.environ, RIRAGI_ISOLATED_CONTAINER='1'):
                args = convert.command(sys.executable, self.work)
                self.assertEqual(args[0], sys.executable)
                self.assertIn('-I', args)
                self.assertTrue(args[-1].endswith('render.py'))
        with patch('convert.sys.platform', 'darwin'), patch.dict(os.environ, RIRAGI_ISOLATED_CONTAINER='1'):
            args = convert.command(sys.executable, self.work)
            self.assertEqual(args[0], '/usr/bin/sandbox-exec')

    def test_no_output_on_failed_render(self):
        self.archive()
        with patch('convert.command', return_value=[
                sys.executable, '-c', "open('world.png', 'wb').close(); exit(1)"]):
            with self.assertRaises(subprocess.CalledProcessError):
                convert.convert(self.work)
        self.assertEqual(list(self.work.iterdir()), [self.input])


@unittest.skipUnless(os.getenv('BLEND_ZIP_PYTHON'), 'requires bpy and an OS sandbox')
class RenderTests(unittest.TestCase):
    def test_blender_preserves_anchors_and_rejects_unsafe_or_ambiguous_inputs(self):
        with tempfile.TemporaryDirectory() as temporary:
            work = Path(temporary)
            python = os.path.abspath(os.environ['BLEND_ZIP_PYTHON'])
            fixture = Path(__file__).resolve().with_name('test_scene.py')
            subprocess.run([python, '-I', '-B', str(fixture)], cwd=work, check=True,
                           env=dict(HOME=str(work), TMPDIR=str(work), XDG_CACHE_HOME=str(work)))
            for key in ['camera', 'external', 'duplicate', 'conflict', 'text', 'output', 'ok']:
                with self.subTest(key=key):
                    job = work / key
                    job.mkdir()
                    with zipfile.ZipFile(job / 'input.zip', 'w', zipfile.ZIP_DEFLATED) as z:
                        z.write(work / (key + '.blend'), '작품.blend')
                    result = subprocess.run(
                        [sys.executable, '-B', str(convert.HERE / 'convert.py'), str(job)],
                        capture_output=True, text=True, timeout=120)
                    if key != 'ok':
                        self.assertNotEqual(result.returncode, 0)
                        self.assertEqual(list(job.iterdir()), [job / 'input.zip'])
                        continue
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(set(p.name for p in job.iterdir()), {'input.zip', *convert.OUTPUTS})
                    frame = json.loads((job / 'frame.json').read_text())
                    self.assertEqual(frame['span'], [8, 6])
                    self.assertEqual(struct.unpack('>II', (job / 'world.png').read_bytes()[16:24]),
                                     (frame['width'], frame['height']))
                    room, = json.loads((job / 'pick.json').read_text())['rooms']
                    self.assertEqual(room['id'], 'atrium')
                    self.assertEqual(room['label'], '중앙 홀')
                    self.assertEqual(room['position'], [1, 0, -1])
                    self.assertEqual(room['count'] * 12, (job / 'pick.bin').stat().st_size)
                    item, = json.loads((job / 'items.json').read_text())
                    self.assertEqual(item, dict(id='seat-1', room='atrium', position=[1, 0, -1]))


if __name__ == '__main__':
    unittest.main()
