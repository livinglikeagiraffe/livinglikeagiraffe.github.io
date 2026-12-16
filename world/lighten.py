"""Derive light web geometry on a disposable copy. The stored original is untouched.

Every room keeps the same triangle budget, so adding a room grows the world by
one room's cost. Small parts keep their silhouette; dense ones are simplified.
"""

import bmesh
import bpy
from mathutils import Vector

from model import AXIS, select, tagged

ROOM_TRIANGLES = 30000
KEEP_BELOW = 24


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


def ratio_for(counts, budget):
    """The largest uniform ratio that brings the room under its budget."""
    def total(r):
        return sum(c if c <= KEEP_BELOW else max(KEEP_BELOW, c * r) for c in counts)

    if total(1) <= budget:
        return 1
    lo, hi = 0.0, 1.0
    for _ in range(30):
        mid = (lo + hi) / 2
        if total(mid) > budget:
            hi = mid
        else:
            lo = mid
    return lo


def lighten(scene, budget=None):
    budget = budget or ROOM_TRIANGLES
    for room in tagged(scene, "roomId").values():
        meshes = as_meshes([o for o in drawn(room) if not hidden_from_camera(o)])
        datas = {}
        for obj in meshes:
            datas.setdefault(obj.data, []).append(obj)
        # Linked copies cost once per object in the joined bake mesh.
        counts = []
        for data, users in datas.items():
            counts += [triangles(data)] * len(users)
        ratio = ratio_for(counts, budget)
        if ratio >= 1:
            continue
        # Add every modifier first: one dependency evaluation serves them all.
        pending = []
        for data, users in datas.items():
            count = triangles(data)
            if count <= KEEP_BELOW:
                continue
            target = max(KEEP_BELOW / count, ratio)
            if target >= 0.95:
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
