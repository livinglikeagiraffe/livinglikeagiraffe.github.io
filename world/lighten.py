"""Derive light web geometry on a disposable copy. The stored original is untouched.

Small parts, thin outlines and hard edges get priority within the room budget.
"""

import bmesh
import bpy
from mathutils import Vector

from model import AXIS, select, tagged

from budget import targets

ROOM_TRIANGLES = 30000


def hidden_from_camera(obj):
    # Light blockers and bounce cards shape the bake but are never seen.
    return not obj.visible_camera


def drawn(room):
    return [
        o
        for o in room.children_recursive
        if o.type in {"MESH", "CURVE", "FONT", "SURFACE", "META"} and not o.hide_render
    ]


def triangles(mesh):
    return sum(len(p.vertices) - 2 for p in mesh.polygons)


def as_meshes(objects):
    """Apply modifiers and convert curves and text. Shared data stays shared."""
    if not objects:
        return []
    layer = bpy.context.view_layer.objects
    objects = [o for o in objects if o.name in layer]
    for obj in objects:
        obj.hide_set(False)
        obj.hide_select = False
    select(objects)
    bpy.ops.object.convert(target="MESH")
    return [o for o in bpy.context.selected_objects if o.type == "MESH"]


def priority(obj, count, lettering):
    if obj.name in lettering:
        return 6
    dims = sorted(abs(x) for x in obj.dimensions)
    thin = dims[0] < .08 * dims[-1]
    # Joined architecture can contain many steps in a single object.
    # A sharp dihedral or an open boundary carries more shape than a
    # comparable extra edge on a smooth dense mesh.
    bm = bmesh.new()
    try:
        bm.from_mesh(obj.data)
        bm.normal_update()
        sharp = sum(e.is_boundary or (e.is_manifold and e.calc_face_angle(0) > .7)
                    for e in bm.edges)
        fraction = sharp / max(1, len(bm.edges))
    finally:
        bm.free()
    return 1 + min(2., 4 * fraction) + int(thin) + 2 * int(count < 512)


def lighten(scene, budget=None, adaptive=False):
    budget = budget or ROOM_TRIANGLES
    for room in tagged(scene, "roomId").values():
        objects = [o for o in drawn(room) if not hidden_from_camera(o)]
        lettering = {o.name for o in objects if o.type in {"FONT", "CURVE"}}
        meshes = as_meshes(objects)
        datas = {}
        for obj in meshes:
            datas.setdefault(obj.data, []).append(obj)
        parts = []
        for data, users in datas.items():
            count = triangles(data)
            weight = priority(users[0], count, lettering) if adaptive else 1
            parts.append((count, len(users), weight))
        pending = []
        for users, target in zip(datas.values(), targets(parts, budget, adaptive)):
            if target >= (1 if adaptive else .95):
                continue
            modifier = users[0].modifiers.new("웹 경량화", "DECIMATE")
            modifier.ratio = target
            modifier.use_collapse_triangulate = True
            pending.append((users, modifier))
        depsgraph = bpy.context.evaluated_depsgraph_get()
        lighter = [
            bpy.data.meshes.new_from_object(
                users[0].evaluated_get(depsgraph), depsgraph=depsgraph
            )
            for users, _ in pending
        ]
        for (users, modifier), light in zip(pending, lighter):
            users[0].modifiers.remove(modifier)
            for user in users:
                user.data = light


def drop_unseen(scene):
    """Remove parts that only shaped the bake before exporting web geometry."""
    for room in tagged(scene, "roomId").values():
        for obj in list(room.children_recursive):
            if obj.type != "EMPTY" and obj.type != "LIGHT" and hidden_from_camera(obj):
                for child in obj.children:
                    child.parent = obj.parent
                bpy.data.objects.remove(obj, do_unlink=True)


def face_away(scene, direction):
    """Allow 14 degrees around the source view for yaw and elevation. Open
    sheets (leaves, signs, flags) render both sides and are kept."""
    toward = (AXIS.inverted().to_3x3() @ Vector(direction)).normalized()
    for room in tagged(scene, "roomId").values():
        for obj in room.children_recursive:
            if obj.type != "MESH" or obj.data.users > 1:
                continue
            normal_matrix = obj.matrix_world.to_3x3().inverted_safe().transposed()
            bm = bmesh.new()
            try:
                bm.from_mesh(obj.data)
                away = [
                    f
                    for f in bm.faces
                    if all(e.is_manifold for e in f.edges)
                    and (normal_matrix @ f.normal).normalized().dot(toward) < -0.25
                ]
                if not away:
                    continue
                bmesh.ops.delete(bm, geom=away, context="FACES")
                bm.to_mesh(obj.data)
            finally:
                bm.free()
            obj.data.update()
