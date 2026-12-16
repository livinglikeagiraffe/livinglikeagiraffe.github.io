"""Bake one room, two independent items and check a shared display atlas."""
import os
import sys
import tempfile
from pathlib import Path
import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "world"))
from bake import bake, prepare_surfaces
from model import empty, inventory
from reference import capture, exploration_rig

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
room = empty(scene, "room")
room["roomId"] = "room"
bpy.ops.object.camera_add(location=(0, 0, 8))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
for i in (-1, 1):
    item = empty(scene, "chair")
    item["itemId"] = "left" if i < 0 else "right"
    item["kind"] = "chair"
    item.parent = room
    item.location.x = i * 2
    bpy.ops.mesh.primitive_cube_add()
    cube = bpy.context.object
    cube.parent = item
    mat = bpy.data.materials.new("test")
    mat.use_nodes = True
    principled = mat.node_tree.nodes.get("Principled BSDF")
    principled.inputs["Emission Color"].default_value = (1, 0, 0, 1) if i < 0 else (0, 1, 0, 1)
    principled.inputs["Emission Strength"].default_value = 1
    cube.data.materials.append(mat)
bpy.context.view_layer.update()
before = inventory(scene)["items"]
with tempfile.TemporaryDirectory() as tmp:
    scene.camera.data.type = "PERSP"
    assert capture(scene, Path(tmp)) is None
    scene.camera.data.type = "ORTHO"
    exploration_rig(scene)
    assert list(room["exploration"])[:5] == [0., 0., 0., 6., 8.]
    light = capture(scene, Path(tmp))
    assert not list(Path(tmp).iterdir())
    bake(scene, Path(tmp), prepare_surfaces(scene), reference=light)
assert inventory(scene)["items"] == before
objects = sorted([o for o in scene.objects if o.type == "MESH"], key=lambda o:o.parent.location.x)
assert len(objects) == 2 and not any(o.hide_render for o in objects)
images = []
for i, obj in enumerate(objects):
    nodes = obj.active_material.node_tree.nodes
    atlas = next(node.image for node in nodes if node.type == "TEX_IMAGE")
    images.append(atlas)
    face = next(f for f in obj.data.polygons if f.normal.z > 0.9)
    uvs = obj.data.uv_layers.active.data
    u,v = [sum(uvs[j].uv[k] for j in face.loop_indices)/len(face.loop_indices) for k in (0,1)]
    width, height = atlas.size
    start = (int(v*height)*width + int(u*width))*4
    rgb = atlas.pixels[start:start+3]
    assert rgb[i] > rgb[1-i], (obj.name,rgb)
assert images[0] == images[1]
print("The two items retain their transforms and independent colours on one room atlas.")
sys.stdout.flush()
os._exit(0)
