"""One display-referred picture for visitors, plus geometry for picking and occlusion.

The artist owns the composition, samples and colour. This module owns how many
pixels the picture has and which rows each worker renders.
"""
import json
import re
from math import ceil, sqrt

import bpy
from mathutils import Vector
from bake import report_percent
from device import on_fastest_device
from model import AXIS, wrap_mesh_anchors, export_glb
from lighten import lighten, drop_unseen, face_away
from surfaces import beam_profile

# Physical pixels per metre of a large high-density laptop at the visitors'
# fixed scale. Finer detail is never shown.
DENSITY = 120
MAX_PIXELS = 24_000_000
# A worker is stopped at 6 GiB or 15 minutes. A whole 24-megapixel frame
# reaches both, so one worker renders at most this much of it.
BAND_PIXELS = 8_000_000
# The denoiser looks across a cut. Render these rows twice and discard them.
OVERLAP = 128
# Nodes whose output pixel depends only on the same input pixel.
POINTWISE = {
    'R_LAYERS', 'COMPOSITE', 'VIEWER', 'REROUTE', 'FRAME', 'RGB', 'VALUE', 'MATH',
    'MIX_RGB', 'CURVE_RGB', 'BRIGHTCONTRAST', 'HUE_SAT', 'HUECORRECT', 'COLORBALANCE',
    'GAMMA', 'EXPOSURE', 'INVERT', 'VALTORGB',
}


def divisible(scene):
    """Whether rows can be rendered apart, and at another size, without changing the look.

    A vignette, glare or blur spans the frame and is tuned in its pixels, as
    are drawn outlines.
    """
    render = scene.render
    composited = render.use_compositing and scene.use_nodes and scene.node_tree
    return not render.use_freestyle and (
        not composited or all(node.type in POINTWISE for node in scene.node_tree.nodes)
    )


def view_span(scene):
    frame = scene.camera.data.view_frame(scene=scene)
    return [max(v[i] for v in frame) - min(v[i] for v in frame) for i in (0, 1)]


def set_raster(scene):
    """Give the scene its published size and return the bands that make it up."""
    render = scene.render
    render.resolution_percentage = 100
    width, height = render.resolution_x, render.resolution_y
    if width * height > MAX_PIXELS:
        raise ValueError("관람용 정사영은 2400만 화소 이하로 설정하세요.")
    if not divisible(scene):
        return [dict(rendered=[0, height], kept=[0, height])]
    needed = DENSITY * max(span / size for span, size in zip(view_span(scene), (width, height)))
    scale = min(needed, sqrt(MAX_PIXELS / (width * height)))
    if scale > 1:
        width, height = int(width * scale), int(height * scale)
        render.resolution_x, render.resolution_y = width, height
    count = ceil(width * height / BAND_PIXELS)
    cuts = [height * i // count for i in range(count + 1)]
    return [
        dict(rendered=[max(0, top - OVERLAP), min(height, bottom + OVERLAP)], kept=[top, bottom])
        for top, bottom in zip(cuts, cuts[1:])
    ]


def render_band(scene, out, index):
    bands = set_raster(scene)
    top, bottom = bands[index]['rendered']
    render = scene.render
    height = render.resolution_y
    render.use_sequencer = False
    render.use_border = render.use_crop_to_border = len(bands) > 1
    render.border_min_x, render.border_max_x = 0, 1
    # Blender truncates to whole pixels. Aim inside the pixel, not at its edge.
    render.border_min_y = (height - bottom + .25) / height
    render.border_max_y = min(1, (height - top + .25) / height)
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA' if render.film_transparent else 'RGB'
    render.image_settings.color_depth = '8'
    render.image_settings.color_management = 'FOLLOW_SCENE'
    render.filepath = str((out / f'plate-{index}.png').resolve())

    def progress(stats, *_):
        match = re.search(r'(?:Rendered (\d+)/(\d+) Tiles, )?Sample (\d+)/(\d+)', str(stats))
        if match:
            tile, tiles, sample, samples = (int(v) if v else d for v, d in zip(match.groups(), (0, 1, 0, 1)))
            # A finished tile still shows its last sample after it is counted.
            # Leave the last tenth to denoising.
            report_percent(out, 90 * (tile + sample % samples / samples) / tiles)

    bpy.app.handlers.render_stats.append(progress)
    try:
        on_fastest_device(scene, lambda: bpy.ops.render.render(write_still=True))
    finally:
        bpy.app.handlers.render_stats.remove(progress)


def publish_geometry(scene, out, direction):
    """Write the picking meshes and the plan of the picture they line up with."""
    bands = set_raster(scene)
    bpy.context.view_layer.update()
    camera = scene.camera
    center = sum(camera.data.view_frame(scene=scene), Vector()) / 4
    center.z = 0
    transform = AXIS @ camera.matrix_world.normalized()
    # Include lens shift, sensor fit, pixel aspect and roll in the same
    # world coordinates as the exported room anchors.
    (out / 'plate.json').write_text(json.dumps(dict(
        eye=list(transform @ center),
        right=list(transform.to_3x3().col[0]),
        up=list(transform.to_3x3().col[1]),
        span=view_span(scene),
        width=scene.render.resolution_x,
        height=scene.render.resolution_y,
        bands=bands,
    )))
    wrap_mesh_anchors(scene)
    lighten(scene, adaptive=True)
    drop_unseen(scene)
    # Emissive cones contribute to the picture but must never block a hit.
    for obj in list(scene.objects):
        if obj.type == 'MESH' and obj.material_slots and all(
            slot.material and beam_profile(slot.material) for slot in obj.material_slots
        ):
            obj.hide_render = True
    face_away(scene, direction)
    export_glb(scene, out / 'raw.glb', proxy=True)
