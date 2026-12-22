"""One display-referred render, plus geometry for picking and occlusion."""
import json
import bpy
from mathutils import Vector
from model import AXIS, wrap_mesh_anchors, export_glb
from lighten import lighten, drop_unseen, face_away
from surfaces import beam_profile


def publish_plate(scene, out, direction):
    bpy.context.view_layer.update()
    camera = scene.camera
    render = scene.render
    frame = camera.data.view_frame(scene=scene)
    center = sum(frame, Vector()) / 4
    center.z = 0
    transform = AXIS @ camera.matrix_world.normalized()
    # Include lens shift, sensor fit, pixel aspect and roll in the same
    # world coordinates as the exported room anchors.
    metadata = dict(
        eye=list(transform @ center),
        right=list(transform.to_3x3().col[0]),
        up=list(transform.to_3x3().col[1]),
        span=[max(v[i] for v in frame) - min(v[i] for v in frame) for i in (0, 1)],
    )
    render.resolution_percentage = 100
    if render.resolution_x * render.resolution_y > 24000000:
        raise ValueError("관람용 정사영은 2400만 화소 이하로 설정하세요.")
    render.use_border = render.use_sequencer = False
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA' if render.film_transparent else 'RGB'
    render.image_settings.color_depth = '8'
    render.image_settings.color_management = 'FOLLOW_SCENE'
    scene.cycles.device = 'CPU'
    render.filepath = str((out / 'plate.png').resolve())
    bpy.ops.render.render(write_still=True)
    (out / 'plate.json').write_text(json.dumps(metadata))
    (out / 'bake.percent').write_text('090')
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
