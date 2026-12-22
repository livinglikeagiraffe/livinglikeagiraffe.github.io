"""Transfer view-dependent Cycles lighting onto visible atlas texels only.

Both buffers are scene-linear and indexed from the bottom left. Correspondence
is tested in world space, not by the room name or by the on-screen colour.
The web chart carries one byte of depth. Full positions remain local.
"""
from tempfile import TemporaryDirectory
from pathlib import Path

import bpy
import numpy as np

from surfaces import surface_kind, beam_profile


def pixels(image):
    data = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
    image.pixels.foreach_get(data)
    return data.reshape(image.size[1], image.size[0], 4)


def exploration_rig(scene):
    """Save the original camera framing before reducing the meshes."""
    from mathutils import Vector
    from model import tagged

    camera = scene.camera
    if not camera or camera.data.type != 'ORTHO':
        return
    rooms = tagged(scene, 'roomId')
    points = [
        o.matrix_world @ Vector(corner)
        for room in rooms.values() for o in [room, *room.children_recursive]
        if o.type in {'MESH', 'CURVE', 'FONT'} and o.visible_camera and not o.hide_render
        for corner in o.bound_box
    ]
    if not points:
        return
    low, high = (Vector(tuple(fn(axis) for axis in zip(*points))) for fn in (min, max))
    center = (low + high) * .5
    eye = camera.matrix_world.translation
    forward = camera.matrix_world.to_quaternion() @ Vector((0, 0, -1))
    distance = max((center - eye).dot(forward), (high - low).length)
    target = eye + forward * distance
    span = max(high.x - low.x, high.y - low.y, 1.)
    size = camera.data.ortho_scale
    r = scene.render
    aspect = r.resolution_x * r.pixel_aspect_x / (r.resolution_y * r.pixel_aspect_y)
    next(iter(rooms.values()))['exploration'] = [
        target.x, target.z, -target.y, span, distance,
        size * min(1, aspect), size * min(1, 1 / aspect),
    ]


def capture(scene, out, *, edge=4096, samples=8):
    camera = scene.camera
    if not camera or camera.data.type != 'ORTHO':
        return None
    render = scene.render
    layer = bpy.context.view_layer
    aspect = render.resolution_x / render.resolution_y
    # The same chart covers the whole world and the close room view.
    # Bound the long edge and retain the camera aspect in either orientation.
    width = round(edge * min(1, aspect))
    height = round(edge * min(1, 1 / aspect))
    if min(width, height) < 64:
        return None
    render.resolution_percentage = 100
    render.resolution_x, render.resolution_y = width, height
    render.use_border = render.use_sequencer = render.use_motion_blur = False
    camera.data.dof.use_dof = False
    render.engine = "CYCLES"
    render.threads_mode = 'FIXED'
    render.threads = 4
    scene.cycles.device = 'CPU'
    # Twice the pixels at roughly the same total ray budget as 2880 x 16.
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    layer.use_pass_position = True
    # Only use the disposable publication scene after saving the handoff.
    scene.use_nodes = True
    render.use_compositing = True
    nodes = scene.node_tree.nodes
    nodes.clear()
    passes = nodes.new('CompositorNodeRLayers')
    passes.layer = layer.name
    output = nodes.new('CompositorNodeOutputFile')
    output.format.file_format = 'OPEN_EXR'
    output.format.color_depth = '32'
    output.format.color_mode = 'RGB'
    output.file_slots[0].path = 'radiance'
    output.file_slots.new('position')
    for k, name in enumerate(('Image', 'Position')):
        scene.node_tree.links.new(passes.outputs[name], output.inputs[k])
    # Transmission is part of the original radiance. Exclude only the
    # emissive cones drawn additively in the viewer. Include transparent
    # front surfaces in the position pass to avoid painting a pane behind it.
    layer.pass_alpha_threshold = 0.0
    hidden = []
    for obj in scene.objects:
        if obj.type != 'MESH' or not obj.visible_camera or not obj.material_slots:
            continue
        if all(beam_profile(s.material) for s in obj.material_slots):
            obj.visible_camera = False
            hidden.append(obj)
    projection = camera.calc_matrix_camera(
        bpy.context.evaluated_depsgraph_get(), x=width, y=height,
        scale_x=render.pixel_aspect_x, scale_y=render.pixel_aspect_y,
    ) @ camera.matrix_world.normalized().inverted()
    buffers = []
    try:
        with TemporaryDirectory(dir=out) as tmp:
            output.base_path = tmp
            bpy.ops.render.render(layer=layer.name)
            for prefix in ('radiance', 'position'):
                path = next(Path(tmp).glob(prefix + '*.exr'))
                image = bpy.data.images.load(str(path), check_existing=False)
                buffers.append(pixels(image))
                bpy.data.images.remove(image)
    finally:
        for obj in hidden:
            obj.visible_camera = True
        nodes.clear()
        scene.use_nodes = False
        layer.use_pass_position = False
    return (*buffers, np.asarray(projection, dtype=np.float32))


def transfer(scene, mesh, uv_name, atlas, reference):
    radiance, surface, projection = reference
    height, width = radiance.shape[:2]
    scale = np.linalg.norm(projection[0, :3]) * width / 2
    pos = bpy.data.images.new('Atlas positions', *atlas.size, alpha=True, float_buffer=True)
    for slot in mesh.material_slots:
        if slot.material:
            slot.material.node_tree.nodes.active.image = pos
    # The position pass accumulates unnormalised samples in Blender 4.2.
    samples, denoise = scene.cycles.samples, scene.cycles.use_denoising
    scene.cycles.samples, scene.cycles.use_denoising = 1, False
    try:
        bpy.ops.object.bake(type='POSITION', margin=12, margin_type='EXTEND',
                            uv_layer=uv_name, use_clear=True)
        coords = pixels(pos).reshape(-1,4)
    finally:
        scene.cycles.samples, scene.cycles.use_denoising = samples, denoise
        for slot in mesh.material_slots:
            if slot.material:
                slot.material.node_tree.nodes.active.image = atlas
        bpy.data.images.remove(pos)
    result = pixels(atlas).reshape(-1, 4)
    for start in range(0, len(coords), 65536):
        xyz = coords[start:start+65536,:3]
        x, y, z = xyz.T
        def axis(row, size):
            a, b, c, d = projection[row]
            return (a*x+b*y+c*z+d+1)*(size/2)-0.5
        u, v = axis(0,width), axis(1,height)
        keep = np.flatnonzero((u>=0)&(v>=0)&(u<width-1)&(v<height-1)&
                              ((x!=0)|(y!=0)|(z!=0)))
        if not len(keep):
            continue
        u, v, xyz = u[keep], v[keep], xyz[keep]
        px, py = u.astype(np.int32), v.astype(np.int32)
        light = np.zeros_like(xyz)
        total = np.zeros(len(xyz), np.float32)
        # Reweight the bilinear footprint at silhouettes. Never sample the
        # foreground across an occlusion, even at the edge of an island.
        for ix, iy in [(px,py), (px+1,py), (px,py+1), (px+1,py+1)]:
            delta = surface[iy,ix,:3] - xyz
            dist2 = np.einsum('ij,ij->i',delta,delta) * scale**2
            weight = (1-abs(u-ix)) * (1-abs(v-iy)) * np.clip(1.1-dist2/100,0,1)
            light += radiance[iy,ix,:3] * weight[:,None]
            total += weight
        src = result[start+keep,:3]
        weight = np.minimum(total*3,1)[:,None]
        result[start+keep,:3] = src*(1-weight) + light*(weight/np.maximum(total[:,None],1e-6))
    # Thin bevels can be narrower than a texel. Replace only dark outliers
    # sandwiched between matching colours, never a continuous shadow edge.
    rgb = result.reshape(atlas.size[1], atlas.size[0], 4)[:, :, :3]
    mid = rgb[1:-1, 1:-1]
    for a, b in ((rgb[:-2, 1:-1], rgb[2:, 1:-1]),
                 (rgb[1:-1, :-2], rgb[1:-1, 2:])):
        lo = np.minimum(a, b)
        mask = ((lo.sum(axis=2) > 4 * mid.sum(axis=2) + .01) &
                (np.abs(a - b).sum(axis=2) < .35 * lo.sum(axis=2)))
        mid[mask] = (a[mask] + b[mask]) * .5
    atlas.pixels.foreach_set(result.ravel())
    atlas.update()


def write_depth(scene, out, reference):
    """Pack normalized eye depth in the otherwise unused opaque chart alpha.

    WebGL uses a top-left glTF UV origin and (x, z, -y) world coordinates.
    Limit the depth interval to room bounds rather than the backdrop.
    """
    from mathutils import Vector
    from model import tagged
    _, surface, projection = reference
    rows = projection.copy()
    direction = rows[2, :3] / np.linalg.norm(rows[2, :3])
    depths = [direction @ np.asarray(o.matrix_world @ Vector(corner))
              for room in tagged(scene, 'roomId').values()
              for o in room.children_recursive if o.type == 'MESH' and not o.hide_render
              for corner in o.bound_box]
    if not depths:
        return None
    low, high = min(depths), max(depths)
    factor = 248 / max(.01, high - low)
    depth = (np.einsum('ijk,k->ij', surface[:,:,:3], direction) - low) * factor + 4
    # Nonzero sentinel avoids transparent black when the image is decoded.
    np.clip(np.rint(depth[::-1]), 1, 255).astype(np.uint8).tofile(out / 'surface.depth')
    rows[0] *= .5
    rows[1] *= -.5
    rows[:2,3] += .5
    rows[2,:3] = direction * factor
    rows[2,3] = 4 - low * factor
    result = rows[:3, [0, 2, 1, 3]].copy()
    result[:,2] *= -1
    return result.ravel().tolist()


def continuous_atlas(scene, out, reference):
    """Use one continuous UV chart for fully visible architectural faces."""
    from bake import display_texture
    radiance = reference[0]
    height, width = radiance.shape[:2]
    image = bpy.data.images.new('Continuous light', width, height, float_buffer=True)
    image.pixels.foreach_set(radiance.ravel())
    image.update()
    try:
        return display_texture(scene, image, out)
    finally:
        bpy.data.images.remove(image)


def chart_visible_faces(obj, uv_name, reference, texture, frame, glass_material=None):
    """Use seamless UVs only on faces with matching positions across the face.

    The position check includes interior points so a wall behind furniture
    keeps its own lightmap. Objects still have normal 3D vertices and depth.
    """
    _, surface, projection = reference
    height, width = surface.shape[:2]
    pixels_per_unit = np.linalg.norm(projection[0, :3]) * width / 2
    mesh = obj.data
    # The triangles of a bevel or a long wall can have quite different
    # visibility. Preserve all corner attributes while splitting n-gons.
    import bmesh
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts)>3])
        bm.to_mesh(mesh)
    finally:
        bm.free()
    mesh.calc_loop_triangles()
    tris = mesh.loop_triangles
    if not tris:
        return
    def read(seq, prop, cols, dtype=np.int32):
        data = np.empty(len(seq) * cols, dtype)
        seq.foreach_get(prop, data)
        return data.reshape(len(seq), cols)
    xyz = read(mesh.vertices, 'co', 3, np.float32)
    transform = np.asarray(obj.matrix_world, dtype=np.float32)
    xyz = xyz @ transform[:3, :3].T + transform[:3, 3]
    uv = (xyz @ projection[:2, :3].T + projection[:2, 3] + 1) * .5
    tri = read(tris, 'vertices', 3)
    parents = read(tris, 'polygon_index', 1).ravel()
    valid = np.ones(len(mesh.polygons), bool)
    screen = uv * np.array([width, height], np.float32)
    size = np.ptp(screen[tri], axis=1).max(axis=1)
    inside = ((uv > 0) & (uv < 1)).all(axis=1)[tri].all(axis=1)
    valid[parents[~inside]] = False
    # Finer checks on larger polygons. Test from the interior to avoid
    # rejecting an entire tile on a single antialiased silhouette sample.
    for low, high, steps in ((0, 24, 3), (24, 96, 7), (96, 384, 16), (384, 1024, 32)):
        indices = np.flatnonzero(inside & (size >= low) & (size < high))
        for i in range(steps + 1):
            for j in range(steps + 1 - i):
                if not len(indices):
                    break
                w = (np.array([i, j, steps-i-j], np.float32) + .15) / (steps + .45)
                faces = tri[indices]
                xy = np.einsum('i,nij->nj', w, screen[faces]).astype(np.int32)
                x = np.clip(xy[:, 0], 0, width-1)
                y = np.clip(xy[:, 1], 0, height-1)
                delta = surface[y, x, :3] - np.einsum('i,nij->nj', w, xyz[faces])
                hidden = np.einsum('ij,ij->i', delta, delta) * pixels_per_unit**2 > 7**2
                valid[parents[indices[hidden]]] = False
                indices = indices[~hidden]
    valid[parents[size >= 1024]] = False
    if not valid.any():
        return
    if glass_material is None:
        material = obj.active_material.copy()
        tex = next(n for n in material.node_tree.nodes if n.type == 'TEX_IMAGE')
        tex.image = texture
    else:
        material = glass_material
        if uv_name not in mesh.uv_layers:
            mesh.uv_layers.new(name=uv_name)
    if frame:
        material["riragiProjection"] = frame
    indices = read(mesh.polygons, 'material_index', 1).ravel()
    indices[valid] = len(mesh.materials)
    mesh.materials.append(material)
    mesh.polygons.foreach_set('material_index', indices)
    layer = mesh.uv_layers[uv_name].data
    coords = read(layer, 'uv', 2, np.float32)
    loops = read(mesh.loops, 'vertex_index', 1).ravel()
    selected = np.repeat(valid, read(mesh.polygons, 'loop_total', 1).ravel())
    coords[selected] = uv[loops[selected]]
    layer.foreach_set('uv', coords.ravel())
    mesh.update()


def chart_transmission(scene, reference, texture, template, frame):
    """Keep live glass on disoccluded faces and avoid changing beam shaders."""
    from model import tagged
    material = template.copy()
    material["riragiFinish"] = "original"
    nodes = material.node_tree.nodes
    next(n for n in nodes if n.type == "TEX_IMAGE").image = texture
    next(n for n in nodes if n.type == "UVMAP").uv_map = "GlassLight"
    for room in tagged(scene, "roomId").values():
        for o in room.children_recursive:
            if o.type != 'MESH' or o.hide_render or not o.visible_camera or not o.material_slots:
                continue
            if not all(surface_kind(s.material) == 'live' and not beam_profile(s.material)
                       for s in o.material_slots):
                continue
            if o.data.users > 1:
                o.data = o.data.copy()
            chart_visible_faces(o, 'GlassLight', reference, texture, frame, material)
