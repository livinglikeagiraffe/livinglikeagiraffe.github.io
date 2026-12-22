"""Re-render the original scene through a room-sized orthographic window."""
import json
from math import ceil

import bpy
import numpy as np
from mathutils import Vector

from lighten import drawn
from model import tagged
from reference import capture, write_depth


def render_detail(scene, out, key):
    source = scene.camera
    if not source or source.data.type != 'ORTHO':
        return
    room = tagged(scene, 'roomId')[key]
    # Bound the actual evaluated vertices, not the eight corners of a
    # world-sized box around a collection of unrelated props.
    graph = bpy.context.evaluated_depsgraph_get()
    basis = source.matrix_world.normalized()
    view = basis.inverted()
    lo, hi = np.full(2, np.inf), np.full(2, -np.inf)
    for obj in drawn(room):
        if not obj.visible_camera:
            continue
        obj = obj.evaluated_get(graph)
        mesh = obj.to_mesh()
        try:
            if not mesh or not mesh.vertices:
                continue
            xyz = np.empty(len(mesh.vertices) * 3, np.float32)
            mesh.vertices.foreach_get('co', xyz)
            m = np.asarray(view @ obj.matrix_world, dtype=np.float32)
            xy = xyz.reshape(-1, 3) @ m[:2, :3].T + m[:2, 3]
            lo = np.minimum(lo, xy.min(axis=0))
            hi = np.maximum(hi, xy.max(axis=0))
        finally:
            obj.to_mesh_clear()
    if not np.isfinite(lo).all() or max(hi - lo) < .001:
        return
    center = (lo + hi) / 2
    span = np.maximum(hi - lo, max(hi - lo) / 8) * 1.045
    edge = min(2304, max(1536, 64 * ceil(max(span) * 148 / 64)))
    render = scene.render
    render.pixel_aspect_x = render.pixel_aspect_y = 1
    render.resolution_x, render.resolution_y = (round(edge * v / max(span)) for v in span)
    camera = bpy.data.objects.new('Room capture', source.data.copy())
    scene.collection.objects.link(camera)
    camera.data.animation_data_clear()
    camera.data.sensor_fit = 'AUTO'
    camera.data.shift_x = camera.data.shift_y = 0
    camera.data.ortho_scale = max(span)
    camera.matrix_world = basis
    camera.location = basis @ Vector((*center, 0))
    scene.camera = camera
    bpy.context.view_layer.update()
    # Keep all other rooms, lights and occluders in this render.
    reference = capture(scene, out, edge=edge, samples=12)
    if reference is None:
        return
    target = out / ('detail-' + key)
    target.mkdir(exist_ok=True)
    frame = write_depth(scene, target, reference)
    if not frame:
        return
    radiance = reference[0]
    height, width = radiance.shape[:2]
    image = bpy.data.images.new('Room light', width, height, float_buffer=True)
    image.pixels.foreach_set(radiance.ravel())
    image.update()
    scene.display_settings.display_device = 'sRGB'
    settings = render.image_settings
    settings.file_format, settings.color_mode, settings.color_depth = 'PNG', 'RGB', '8'
    settings.color_management = 'FOLLOW_SCENE'
    image.save_render(str(target / 'light.png'), scene=scene)
    (target / 'frame.json').write_text(json.dumps(frame))
