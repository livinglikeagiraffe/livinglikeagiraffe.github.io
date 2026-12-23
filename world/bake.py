"""Bake opaque surfaces in the disposable publication scene. Keep glass live."""

from pathlib import Path
from tempfile import TemporaryDirectory

import bmesh
import bpy
import numpy as np
from bpy_extras.mesh_utils import mesh_linked_uv_islands
from mathutils import Vector
from model import parent_at, select, tagged, wrap_mesh_anchors
from surfaces import surface_kind, beam_profile


# A room in the studio is a sketch to arrange furniture in: few samples,
# cleaned afterwards.
STUDIO_ATLAS = 1280
STUDIO_SAMPLES = 4


def keep_faces(obj, kinds, keep):
    mesh = obj.data
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        discard = [face for face in bm.faces if kinds[face.material_index] != keep]
        bmesh.ops.delete(bm, geom=discard, context="FACES")
        bm.to_mesh(mesh)
    finally:
        bm.free()
    for i in reversed(range(len(kinds))):
        if kinds[i] != keep:
            mesh.materials.pop(index=i)
    mesh.update()


def prepare_surfaces(scene, *, adaptive=False):
    from lighten import hidden_from_camera, lighten

    wrap_mesh_anchors(scene)
    lighten(scene, adaptive=adaptive)
    receivers = set()
    policies = {}
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objects = {
        o for room in tagged(scene, "roomId").values() for o in room.children_recursive
    }
    for obj in sorted(objects, key=lambda o: o.name):
        if obj.type not in {"MESH", "FONT", "CURVE"} or obj.hide_render:
            continue
        if hidden_from_camera(obj):
            continue
        slots = obj.evaluated_get(depsgraph).material_slots
        kinds = []
        for slot in slots:
            mat = slot.material
            if mat not in policies:
                policies[mat] = surface_kind(mat)
                profile = beam_profile(mat)
                if profile:
                    mat.original["riragiBeam"] = profile
            kinds.append(policies[mat])
        if not kinds or set(kinds) == {"bake"}:
            receivers.add(obj)
            continue
        if set(kinds) == {"live"}:
            continue
        # Split evaluated faces, not slots on the original mesh. Modifiers may
        # produce geometry, and a joined room can contain all three policies.
        select([obj])
        bpy.ops.object.convert(target="MESH")
        obj = bpy.context.object
        obj.data = obj.data.copy()
        # Studio color overrides live on the object. Bind them to the private
        # mesh before compacting slots, so the kept faces retain their material.
        for slot in obj.material_slots:
            if slot.link == "OBJECT":
                material = slot.material
                slot.link = "DATA"
                slot.material = material
        used = {kinds[f.material_index] for f in obj.data.polygons}
        if not used - {"volume"}:
            keep_faces(obj, kinds, None)
            continue
        if {"live", "bake"} <= used:
            glass = obj.copy()
            glass.data = obj.data.copy()
            scene.collection.objects.link(glass)
            keep_faces(glass, kinds, "live")
        if "bake" in used:
            keep_faces(obj, kinds, "bake")
            receivers.add(obj)
        else:
            keep_faces(obj, kinds, "live")
    return receivers


def render_meshes(objects, owner):
    if not objects:
        return None
    for obj in objects:
        if obj.data.users > 1:
            obj.data = obj.data.copy()
    select(objects)
    bpy.ops.object.convert(target="MESH", keep_original=False)
    if len(bpy.context.selected_objects) > 1:
        bpy.ops.object.join()
    mesh = bpy.context.object
    parent_at(mesh, owner)
    return mesh


def display_texture(scene, linear_image, out):
    # glTF base colour/emission textures use sRGB. Preserve the scene's view,
    # look and exposure while targeting the web display on this disposable copy.
    if not linear_image.is_float:
        raise ValueError("장면 색 변환에는 부동소수점 베이크 이미지가 필요합니다.")
    settings = scene.render.image_settings
    scene.display_settings.display_device = "sRGB"
    settings.file_format = "PNG"
    settings.color_mode = "RGB"
    settings.color_depth = "8"
    settings.color_management = "FOLLOW_SCENE"
    with TemporaryDirectory(dir=out) as directory:
        filename = str(Path(directory) / "display.png")
        linear_image.save_render(filename, scene=scene)
        texture = bpy.data.images.load(filename, check_existing=False)
        texture.name = linear_image.name + " sRGB"
        texture.colorspace_settings.name = "sRGB"
        texture.pack()
        return texture


def pack_studio(objects, resolution, toward):
    """Unwrap a room so its texels go to what the studio opens on.

    smart_project's own margin grows with the number of islands: a room of
    thousands spent nine tenths of its atlas on gaps. Faces turned away from
    the opening view keep a quarter of the texels for when the view is turned.
    """
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.smart_project(island_margin=0)
    bpy.ops.object.mode_set(mode="OBJECT")
    for obj in objects:
        mesh = obj.data
        turn = obj.matrix_world.to_3x3().inverted_safe().transposed()
        facing = turn.transposed() @ toward
        uvs = mesh.uv_layers.active.data
        for island in mesh_linked_uv_islands(mesh):
            faces = [mesh.polygons[i] for i in island]
            if sum(face.area * face.normal.dot(facing) for face in faces) >= 0:
                continue
            for face in faces:
                for loop in face.loop_indices:
                    uvs[loop].uv *= 0.5
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(
        margin_method="FRACTION",
        margin=2 / resolution,
        shape_method="AABB",
        rotate_method="AXIS_ALIGNED",
    )
    bpy.ops.object.mode_set(mode="OBJECT")


def denoise(noisy, albedo, out):
    """Clean a low-sample atlas, keeping the pattern the surface colour shows.

    Cycles would denoise before it fills the gaps between islands and pull
    their black into every edge, so this runs on the finished image.
    """
    scene = bpy.data.scenes.new("Studio denoise")
    try:
        width, height = noisy.size
        scene.render.resolution_x, scene.render.resolution_y = width, height
        scene.render.resolution_percentage = 100
        scene.view_settings.view_transform = "Raw"
        scene.camera = bpy.data.objects.new("Studio denoise", bpy.data.cameras.new("Studio denoise"))
        scene.collection.objects.link(scene.camera)
        scene.use_nodes = True
        nodes, links = scene.node_tree.nodes, scene.node_tree.links
        nodes.clear()
        clean = nodes.new("CompositorNodeDenoise")
        clean.prefilter = "NONE"
        for image, socket in ((noisy, "Image"), (albedo, "Albedo")):
            source = nodes.new("CompositorNodeImage")
            source.image = image
            links.new(source.outputs["Image"], clean.inputs[socket])
        links.new(clean.outputs["Image"], nodes.new("CompositorNodeComposite").inputs["Image"])
        settings = scene.render.image_settings
        settings.file_format, settings.color_mode, settings.color_depth = "OPEN_EXR", "RGBA", "32"
        pixels = np.empty(width * height * 4, dtype=np.float32)
        with TemporaryDirectory(dir=out) as directory:
            # A window-less Blender draws no viewer image; a file is the way out.
            scene.render.filepath = str(Path(directory) / "clean.exr")
            bpy.ops.render.render(scene=scene.name, write_still=True)
            result = bpy.data.images.load(scene.render.filepath)
            result.pixels.foreach_get(pixels)
            bpy.data.images.remove(result)
        noisy.pixels.foreach_set(pixels)
        noisy.update()
    finally:
        camera = scene.camera
        bpy.data.scenes.remove(scene)
        if camera:
            bpy.data.cameras.remove(camera.data)


def report_percent(out, value):
    # The parent creates this file only for jobs with a progress display.
    progress = out / "bake.percent"
    if progress.is_file():
        with progress.open("r+b", buffering=0) as stream:
            stream.write(f"{int(value):03d}".encode("ascii"))


def bake(scene, out, receivers, *, fixed_only=False):
    # Objects outside rooms (ground, sky cards, light blockers) are the
    # author's lighting setup. They shade the rooms but are never exported.
    rooms = tagged(scene, "roomId")
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    # Private editing still uses the fast fixed-surface pass. Publication
    # needs extra samples and UV padding at the visitor camera's zoom range.
    scene.cycles.samples = STUDIO_SAMPLES if fixed_only else 18
    # The original camera anchors the highlight pass for the bounded tour.
    passes = {"DIRECT", "INDIRECT", "DIFFUSE", "EMIT"}
    if not fixed_only and scene.camera and scene.camera.data.type == "ORTHO":
        scene.render.bake.view_from = "ACTIVE_CAMERA"
        passes.add("GLOSSY")
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    field = None
    if fixed_only:
        # Without a camera, from above and in front, as the web looks.
        toward = (
            scene.camera.matrix_world.to_3x3() @ Vector((0, 0, 1))
            if scene.camera
            else Vector((1, -1, 1))
        ).normalized()
        from light_field import capture
        from source_lights import sources
        lamps = [obj for obj in sources(scene).values() if not obj.hide_render]
        field = {"field": capture(scene, rooms)}
        for obj in lamps:
            obj.hide_render = True
        field["ambientField"] = capture(scene, rooms)
        for obj in lamps:
            obj.hide_render = False
    outputs = []
    groups = {}
    for key, room in rooms.items():
        owners = [room, *[child for child in room.children if "itemId" in child]]
        for owner in ([room] if fixed_only else owners):
            children = [owner, *owner.children_recursive]
            if owner == room:
                editable = {
                    o for item in owners[1:] for o in [item, *item.children_recursive]
                }
                children = [o for o in children if o not in editable]
            meshes = [o for o in children if o in receivers]
            if meshes:
                groups.setdefault(key, []).append((owner, meshes))
    total = len(groups) * (2 if fixed_only else 1)
    completed = 0

    def report():
        report_percent(out, 100 * completed // total if total else 100)

    report()
    # Share an atlas, never a transform. Multi-object edit mode packs the
    # islands together while each item stays under its own original anchor.
    for key, members in groups.items():
        targets = []
        for owner, meshes in members:
            mesh = render_meshes(meshes, owner if owner not in meshes else owner.parent)
            if not mesh:
                continue
            mesh.name = key + " display"
            for slot in mesh.material_slots:
                if slot.material:
                    slot.material = slot.material.copy()
            layers = mesh.data.uv_layers
            if "BakedLight" in layers:
                layers["BakedLight"].name = "SourceLight"
            layers.active = layers.new(name="BakedLight")
            targets.append((mesh, owner.get("finish", "original")))
        if not targets:
            continue
        uv_name = "BakedLight"
        select([obj for obj, _ in targets])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        if fixed_only:
            resolution = STUDIO_ATLAS
            bpy.ops.object.mode_set(mode="OBJECT")
            pack_studio([obj for obj, _ in targets], resolution, toward)
        else:
            resolution = 2048 if len(targets) > 1 else 1536
            bpy.ops.uv.smart_project(island_margin=0.003)
            bpy.ops.object.mode_set(mode="OBJECT")
        image = bpy.data.images.new(
            "Light " + key, resolution, resolution, alpha=False, float_buffer=True
        )
        for slot in (slot for obj, _ in targets for slot in obj.material_slots):
            if not slot.material:
                continue
            mat = slot.material
            mat.use_nodes = True
            tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
            tex.image = image
            mat.node_tree.nodes.active = tex
        # Cycles visits every selected object separately, even when they
        # share an image. Bake a disposable joined copy once. The source
        # meshes retain the same UVs and their individual transform nodes.
        combined = None
        if len(targets) > 1:
            copies = []
            for obj, _ in targets:
                copy = obj.copy()
                copy.data = obj.data.copy()
                scene.collection.objects.link(copy)
                copies.append(copy)
                obj.hide_render = True
            bpy.context.view_layer.update()
            select(copies)
            bpy.ops.object.join()
            combined = bpy.context.object
            combined.data.uv_layers.active = combined.data.uv_layers[uv_name]
        bpy.ops.object.bake(
            type="COMBINED",
            pass_filter=passes,
            margin=2 if fixed_only else 12,
            margin_type="ADJACENT_FACES" if fixed_only else "EXTEND",
            uv_layer=uv_name,
        )
        if combined is not None:
            bpy.data.objects.remove(combined, do_unlink=True)
            for obj, _ in targets:
                obj.hide_render = False
            bpy.context.view_layer.update()
        completed += 1
        report()
        albedo = None
        if fixed_only:
            albedo = bpy.data.images.new(key + " surface colour", resolution, resolution, alpha=False)
            for slot in targets[0][0].material_slots:
                if slot.material:
                    slot.material.node_tree.nodes.active.image = albedo
            bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, margin=2, uv_layer=uv_name)
            denoise(image, albedo, out)
            albedo.pack()
            completed += 1
            report()
        outputs.extend((obj, image, albedo, uv_name, finish) for obj, finish in targets)
    # Preserve the original bounce lighting until every target has been baked.
    atlases = {}
    for mesh, image, albedo, uv_name, finish in outputs:
        for name in list(mesh.data.uv_layers.keys()):
            if name != uv_name:
                mesh.data.uv_layers.remove(mesh.data.uv_layers[name])
        mesh.data.uv_layers[uv_name].active_render = True
        if image not in atlases:
            atlases[image] = display_texture(scene, image, out)
        texture = atlases[image]
        mat = bpy.data.materials.new(mesh.name + " baked")
        mat["riragiBaked"] = True
        mat["riragiFinish"] = finish
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        nodes.clear()
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = texture
        coords = nodes.new("ShaderNodeUVMap")
        coords.uv_map = uv_name
        emit = nodes.new("ShaderNodeEmission")
        output = nodes.new("ShaderNodeOutputMaterial")
        links = mat.node_tree.links
        links.new(coords.outputs["UV"], tex.inputs["Vector"])
        links.new(tex.outputs["Color"], emit.inputs["Color"])
        links.new(emit.outputs[0], output.inputs["Surface"])
        if albedo:
            # Carry two textures on the same UVs in the private editor only.
            mat["studioReceiver"] = True
            surface = nodes.new("ShaderNodeBsdfPrincipled")
            raw = nodes.new("ShaderNodeTexImage")
            raw.image = albedo
            links.new(coords.outputs["UV"], raw.inputs["Vector"])
            links.new(raw.outputs["Color"], surface.inputs["Base Color"])
            links.new(tex.outputs["Color"], surface.inputs["Emission Color"])
            surface.inputs["Emission Strength"].default_value = 1
            links.new(surface.outputs[0], output.inputs["Surface"])
        mesh.data.materials.clear()
        mesh.data.materials.append(mat)
    return field
