"""Bands of a published picture join into the frame that one render would give."""
import json
import os
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "world"))
import plate

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
render = scene.render
render.engine = "CYCLES"
render.threads_mode, render.threads = "FIXED", 4
scene.cycles.samples = 16
scene.cycles.use_adaptive_sampling = True
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new("World")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.5, .6, .8, 1)
bpy.ops.mesh.primitive_plane_add(size=12)
for i in range(40):
    bpy.ops.mesh.primitive_cube_add(size=.35, location=(i % 8 - 3.5, i // 8 * 1.2 - 2.5, .2), rotation=(0, 0, i))
bpy.ops.object.light_add(type="SUN", rotation=(.6, .3, 0))
bpy.context.object.data.energy = 3
bpy.ops.object.camera_add(location=(0, -2, 9), rotation=(.2, 0, 0))
camera = scene.camera = bpy.context.object
camera.data.type = "ORTHO"
camera.data.ortho_scale = 8
camera.data.shift_x = .02


def size(width, height, **limits):
    render.resolution_x, render.resolution_y = width, height
    for key, value in dict(DENSITY=60, MAX_PIXELS=24_000_000, BAND_PIXELS=8_000_000, OVERLAP=64, **limits).items():
        setattr(plate, key, value)
    return plate.set_raster(scene)


def dims():
    return render.resolution_x, render.resolution_y


def picture(bands, tmp):
    rows = []
    for index, band in enumerate(bands):
        render.resolution_x, render.resolution_y = authored
        plate.render_band(scene, tmp, index)
        image = bpy.data.images.load(str(tmp / f"plate-{index}.png"), check_existing=False)
        w, h = image.size
        (top, bottom), (first, last) = band["rendered"], band["kept"]
        assert (w, h) == (dims()[0], bottom - top), (w, h, band)
        pixels = np.empty(w * h * image.channels, np.float32)
        image.pixels.foreach_get(pixels)
        rows.append(pixels.reshape(h, w, -1)[::-1][first - top:last - top, :, :3] * 255)
        bpy.data.images.remove(image)
    return np.concatenate(rows)


# The visitor scale decides the size. The artist decides only the composition.
render.resolution_x, render.resolution_y = 400, 300
span = plate.view_span(scene)
size(400, 300)
assert np.allclose(dims(), (480, 360), atol=1) and np.allclose(plate.view_span(scene), span, rtol=.005)
size(1200, 900)
assert dims() == (1200, 900), "a finer authored size must survive"
size(400, 300)
plate.DENSITY, plate.MAX_PIXELS = 1000, 200_000
plate.set_raster(scene)
assert 190_000 < dims()[0] * dims()[1] <= 200_000
try:
    render.resolution_x = render.resolution_y = 5000
    plate.MAX_PIXELS = 24_000_000
    plate.set_raster(scene)
    raise AssertionError("an oversized frame must be rejected")
except ValueError:
    pass

authored = 400, 300
with tempfile.TemporaryDirectory() as directory:
    tmp = Path(directory)
    one = size(*authored)
    whole = picture(one, tmp)
    assert len(one) == 1
    plate.BAND_PIXELS = 60_000
    render.resolution_x, render.resolution_y = authored
    several = plate.set_raster(scene)
    assert len(several) == 3
    joined = picture(several, tmp)
    assert joined.shape == whole.shape
    psnr = 10 * np.log10(255 ** 2 / np.mean((joined - whole) ** 2))
    cuts = [band["kept"][1] for band in several[:-1]]
    # A visible line is a step between two rows that the whole frame lacks.
    step = max(abs(np.mean((joined[c] - joined[c - 1]) - (whole[c] - whole[c - 1]))) for c in cuts)
    print(f"bands against whole frame: {psnr:.1f} dB, step at cuts {step:.3f}/255")
    assert psnr > 45 and step < .25

    # Grading each pixel alone may be split. A vignette spans the frame.
    scene.use_nodes = True
    nodes, links = scene.node_tree.nodes, scene.node_tree.links
    layers, output = (next(n for n in nodes if n.type == t) for t in ("R_LAYERS", "COMPOSITE"))
    grade = nodes.new("CompositorNodeGamma")
    grade.inputs[1].default_value = 1.4
    links.new(layers.outputs[0], grade.inputs[0])
    links.new(grade.outputs[0], output.inputs[0])
    render.resolution_x, render.resolution_y = authored
    assert plate.set_raster(scene) == several
    graded = picture(several, tmp)
    plate.BAND_PIXELS = 8_000_000
    whole = picture(one, tmp)
    psnr = 10 * np.log10(255 ** 2 / np.mean((graded - whole) ** 2))
    print(f"graded bands against whole frame: {psnr:.1f} dB")
    assert psnr > 45 and np.mean(abs(graded - joined)) > 2

    plate.BAND_PIXELS = 60_000
    nodes.new("CompositorNodeEllipseMask")
    render.resolution_x, render.resolution_y = authored
    assert plate.set_raster(scene) == [dict(rendered=[0, 300], kept=[0, 300])]
    assert dims() == authored
    render.use_compositing = False
    assert plate.set_raster(scene) == several

print("Published pictures keep the composition at every size and in every band.")
sys.stdout.flush()
os._exit(0)
