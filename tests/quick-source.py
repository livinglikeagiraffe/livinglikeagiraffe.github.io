"""Lowers the samples of a source file: the checks read the publishing flow, not the noise."""
import sys

import bpy

path = sys.argv[1]
bpy.ops.wm.open_mainfile(filepath=path, use_scripts=False)
for scene in bpy.data.scenes:
    scene.cycles.samples = 1
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
