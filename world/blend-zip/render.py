"""Run only through convert.py, with an isolated working directory."""
import gzip
import json
import os
from pathlib import Path
import re
import struct
import sys
import time

import bpy
from mathutils import Matrix, Vector
import numpy as np
import zstandard

MODEL = Path('model.blend')
MAX_BYTES = 512 * 1024**2
MAX_PIXELS = 24_000_000
MAX_TRIANGLES = 8_000_000
MAX_PICK = 2_000_000


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def inspect_blocks():
    """Limit expansion before native loading and reject linked libraries and code."""
    with MODEL.open('rb') as source:
        magic = source.read(4)
        source.seek(0)
        reader = source
        if magic == b'\x28\xb5\x2f\xfd':
            reader = zstandard.ZstdDecompressor(max_window_size=128 * 1024**2).stream_reader(
                source, read_across_frames=True)
        elif magic.startswith(b'\x1f\x8b'):
            reader = gzip.GzipFile(fileobj=source)
        with reader:
            head = reader.read(12)
            # Blender 5 introduced a 17-byte file header and a 64-bit block length.
            if head.startswith(b'BLENDER-v') and head[9:].isdigit():
                block = struct.Struct('<4sI16x')
                size = 12
            elif head == b'BLENDER17-01' and re.fullmatch(rb'v[0-9]{4}', reader.read(5)):
                block = struct.Struct('<4s12xQ8x')
                size = 17
            else:
                raise ValueError('이 Blender 저장 형식을 지원하지 않습니다.')
            while True:
                header = reader.read(block.size)
                require(len(header) == block.size, '원본 파일이 손상되었습니다.')
                code, length = block.unpack(header)
                require(code.rstrip(b'\0') not in (b'TX', b'LI'), '외부 연결 또는 스크립트가 있는 원본입니다.')
                size += length + len(header)
                require(size <= MAX_BYTES, '압축 해제된 원본이 너무 큽니다.')
                while length:
                    part = reader.read(min(length, 1024**2))
                    require(part, '원본 파일이 손상되었습니다.')
                    length -= len(part)
                if code == b'ENDB':
                    require(not reader.read(1), '원본 끝에 불필요한 데이터가 있습니다.')
                    break


def load_scene():
    inspect_blocks()
    prefs = bpy.context.preferences.filepaths
    prefs.use_scripts_auto_execute = False
    prefs.use_auto_save_temporary_files = False
    bpy.ops.wm.open_mainfile(filepath=str(MODEL.resolve()), load_ui=False, use_scripts=False)
    data = bpy.data
    scene = bpy.context.scene
    render = scene.render
    require(not bpy.context.preferences.filepaths.use_scripts_auto_execute and len(data.scenes) == 1,
            '장면 한 개만 포함된 원본을 선택해 주세요.')
    require(not any((data.libraries, data.texts, data.cache_files, data.movieclips,
                     data.sounds, data.volumes)), '외부 파일이나 스크립트가 있는 원본입니다.')
    require(all(i.packed_file or i.source in ('GENERATED', 'VIEWER') for i in data.images)
            and all(f.packed_file or f.filepath == '<builtin>' for f in data.fonts),
            '그림과 글꼴을 원본 안에 포함해 주세요.')
    require(not scene.sequence_editor or not scene.sequence_editor.strips_all,
            '영상 편집 자료가 포함된 원본입니다.')
    camera = scene.camera
    require(camera and camera.data.type == 'ORTHO' and
            sum(o.type == 'CAMERA' for o in scene.objects) == 1, '정사영 카메라 한 대를 지정해 주세요.')
    require(max(render.resolution_x, render.resolution_y) <= 16384
            and render.resolution_x * render.resolution_y <= MAX_PIXELS,
            '관람용 정사영은 2400만 화소 이하로 설정하세요.')
    require(len(scene.objects) <= 100_000, '원본에 물체가 너무 많습니다.')
    ids = list(data.user_map())
    trees = set(data.node_groups)
    for block in ids:
        tree = getattr(block, 'node_tree', None)
        if tree:
            trees.add(tree)
    compositor = scene.compositing_node_group
    if compositor:
        trees.add(compositor)
    for tree in trees:
        for node in tree.nodes:
            require(node.type not in ('SCRIPT', 'OUTPUT_FILE') and
                    node.bl_idname not in ('CompositorNodeOutputFile', 'ShaderNodeScript'),
                    '스크립트 또는 별도 파일 출력 노드를 사용할 수 없습니다.')
    for block in [*ids, *trees]:
        anim = getattr(block, 'animation_data', None)
        if anim:
            for curve in anim.drivers:
                curve.mute = True
    render.use_sequencer = render.use_freestyle = render.use_stamp = False
    render.use_border = render.use_crop_to_border = render.use_multiview = False
    render.engine = 'CYCLES'
    scene.cycles.shading_system = False
    scene.cycles.device = 'CPU'
    scene.cycles.denoising_use_gpu = False
    render.resolution_percentage = 100
    render.threads_mode = 'FIXED'
    render.threads = min(9, max(1, os.cpu_count() or 1))
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA' if render.film_transparent else 'RGB'
    render.image_settings.color_management = 'FOLLOW_SCENE'
    render.image_settings.color_depth = '8'
    render.image_settings.compression = 15
    render.filepath = str(Path('world.png').resolve())
    bpy.context.view_layer.update()
    return scene


def y_up(v):
    require(all(abs(n) <= 10_000 for n in v), '카메라와 방, 가구 위치를 확인해 주세요.')
    return [v.x, v.z, -v.y]


def projection(scene):
    camera = scene.camera
    transform = camera.matrix_world.normalized()
    axes = transform.to_3x3()
    corners = camera.data.view_frame(scene=scene)
    center = sum(corners, Vector()) / 4
    center.z = 0
    span = [max(p[i] for p in corners) - min(p[i] for p in corners) for i in (0, 1)]
    eye, forward = y_up(transform @ center), y_up(-axes.col[2])
    w, h = scene.render.resolution_x, scene.render.resolution_y
    require(eye[1] > 0 and -0.98 < forward[1] < -0.2 and min(span) >= 0.01
            and abs(span[0] * h - span[1] * w) <= max(span),
            '위에서 내려다보는 정사영 카메라와 정사각형 픽셀을 사용해 주세요.')
    return dict(eye=eye, right=y_up(axes.col[0]), up=y_up(axes.col[1]),
                forward=forward, span=span, width=w, height=h)


def identifier(obj, key):
    value = obj[key]
    pattern = r'[a-z0-9][a-z0-9-]{0,63}' if key == 'roomId' else r'[a-z0-9][a-z0-9-]{0,95}'
    require(isinstance(value, str) and re.fullmatch(pattern, value)
            and value not in ('constructor', 'prototype'),
            '방과 가구의 식별자를 확인해 주세요.')
    return value


def parent_room(obj):
    while obj:
        if 'roomId' in obj:
            return obj['roomId']
        obj = obj.parent
    return None


def anchors(scene):
    rooms, items = {}, {}
    for obj in scene.objects:
        if 'roomId' in obj:
            key = identifier(obj, 'roomId')
            require(key not in rooms and not parent_room(obj.parent), '방 이름이 중복되거나 겹칩니다.')
            rooms[key] = obj
    require(1 <= len(rooms) <= 32, '방을 1개에서 32개까지 지정해 주세요.')
    for obj in scene.objects:
        if 'itemId' in obj:
            key = identifier(obj, 'itemId')
            room = parent_room(obj)
            require(len(items) < 1024 and key not in rooms and key not in items and room in rooms,
                    '가구 이름과 소속 방을 확인해 주세요.')
            items[key] = dict(id=key, room=room, position=y_up(obj.matrix_world.translation))
    return rooms, list(items.values())


def write_json(name, data):
    Path(name).write_text(json.dumps(data, allow_nan=False, ensure_ascii=False), encoding='utf-8')


def source_controls(scene, rooms):
    objects = {}
    rows = []
    for obj in sorted(scene.objects, key=lambda o: o.name):
        light = obj.type == 'LIGHT'
        if not light and 'itemId' not in obj:
            continue
        if light:
            import hashlib
            key = 'light:' + hashlib.sha256(obj.name.encode()).hexdigest()[:24]
        else:
            key = identifier(obj, 'itemId')
        room = parent_room(obj)
        if not room and light:
            room = infer_room(np.array([list(obj.matrix_world.translation)]), rooms)
        label = obj.get('이동 대상') or obj.get('label') or obj.name
        objects[key] = obj
        rows.append(dict(key=key, label=str(label)[:100], room=room,
                         kind='light' if light else 'item'))
    require(len(rows) <= 1536, '편집할 가구와 조명이 너무 많습니다.')
    return objects, rows


def apply_changes(objects, changes):
    require(isinstance(changes, list) and len(changes) <= 1024, '수정 목록을 확인하세요.')
    seen = set()
    # Parents move before their child lights. Translation uses Blender world
    # axes in centimetres, rotation is about the control's own origin.
    def depth(edit):
        node = objects.get(edit.get('key'))
        require(node, '원본에서 수정할 항목을 찾을 수 없습니다.')
        n = 0
        while node.parent:
            n += 1
            node = node.parent
        return n
    for edit in sorted(changes, key=depth):
        key = edit['key']
        obj = objects[key]
        require(key not in seen, '수정 대상이 중복되었습니다.')
        seen.add(key)
        limits = dict(x=(-1200,1200), y=(-1200,1200), z=(-600,600), angle=(-360,360))
        if obj.type == 'LIGHT':
            limits['power'] = (0,500)
        for k, value in edit.items():
            if k != 'key':
                require(k in limits and type(value) is int and limits[k][0] <= value <= limits[k][1],
                        '수정 범위를 확인하세요.')
        if any(edit.get(k) for k in ('x','y','z','angle')):
            import math
            matrix = obj.matrix_world.copy()
            offset = Vector([edit.get(k, 0)/100 for k in ('x','y','z')])
            at = matrix.translation.copy()
            matrix = Matrix.Rotation(math.radians(edit.get('angle', 0)), 4, 'Z') @ matrix
            matrix.translation = at + offset
            obj.matrix_world = matrix
            bpy.context.view_layer.update()
            require((obj.matrix_world.translation - matrix.translation).length < 0.001,
                    '위치가 고정된 항목입니다.')
        if 'power' in edit:
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            obj.data.energy *= edit['power']/100
    bpy.context.view_layer.update()


def run():
    scene = load_scene()
    rooms, items = anchors(scene)
    settings = Path('settings.json')
    options = json.loads(settings.read_bytes()) if settings.exists() else {}
    objects, controls = source_controls(scene, rooms)
    write_json('controls.json', dict(controls=controls, frame=projection(scene), items=items,
               rooms=[dict(id=k, position=y_up(o.matrix_world.translation)) for k,o in rooms.items()]))
    if options.get('indexOnly'):
        return
    apply_changes(objects, options.get('edits', []))
    rooms, items = anchors(scene)
    frame = projection(scene)
    write_json('frame.json', frame)
    write_json('items.json', items)
    print('render', frame, 'rooms', len(rooms), 'items', len(items),
          'samples', scene.cycles.samples, 'composite', scene.render.use_compositing, flush=True)
    start = time.monotonic()
    require('FINISHED' in bpy.ops.render.render(write_still=True), '그림을 만들지 못했습니다.')
    print('rendered', round(time.monotonic() - start, 2), flush=True)
    write_geometry(scene, rooms)


def infer_room(points, rooms):
    low, high = points.min(axis=0), points.max(axis=0)
    if (high - low).max() >= 30:
        return None
    x, y, _ = (low + high) / 2
    for key, anchor in rooms.items():
        bounds = anchor.get('boundsXY')
        if bounds is not None:
            x0, y0, x1, y1 = bounds
            if x0 <= x <= x1 and y0 <= y <= y1:
                return key
    return None


def write_geometry(scene, rooms):
    deps = bpy.context.evaluated_depsgraph_get()
    groups = {key: [] for key in rooms}
    direction = np.array(-scene.camera.matrix_world.normalized().col[2].xyz, dtype=np.float32)
    total = kept = 0
    for obj in scene.objects:
        if obj.type not in ('MESH', 'CURVE', 'FONT', 'SURFACE') or obj.hide_render or not obj.visible_camera:
            continue
        if obj.users_collection and all(c.hide_render for c in obj.users_collection):
            continue
        evaluated = obj.evaluated_get(deps)
        mesh = evaluated.to_mesh()
        if not mesh:
            continue
        try:
            if not mesh.vertices:
                continue
            mesh.calc_loop_triangles()
            total += len(mesh.loop_triangles)
            require(total <= MAX_TRIANGLES, '원본 메시가 너무 큽니다.')
            points = np.empty(len(mesh.vertices) * 3, np.float32)
            mesh.vertices.foreach_get('co', points)
            matrix = np.array(evaluated.matrix_world, dtype=np.float32)
            points = points.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
            room = parent_room(obj) or infer_room(points, rooms)
            if not room:
                continue
            indices = np.empty(len(mesh.loop_triangles) * 3, np.int32)
            mesh.loop_triangles.foreach_get('vertices', indices)
            tris = points[indices.reshape(-1, 3)]
            normals = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
            visible = tris[np.abs(normals @ direction) > 0.002]
            kept += len(visible)
            require(kept <= MAX_PICK, '클릭용 메시가 너무 큽니다.')
            if len(visible):
                groups[room].append(visible.reshape(-1, 3))
        finally:
            evaluated.to_mesh_clear()

    rows = []
    with Path('pick.bin').open('xb') as dest:
        for key, parts in groups.items():
            require(parts, '클릭할 수 있는 물체가 없는 방이 있습니다.')
            points = np.vstack(parts)[:, [0, 2, 1]].copy()
            points[:, 2] *= -1
            require(np.isfinite(points).all(), '좌표를 확인해 주세요.')
            anchor = rooms[key]
            row = dict(id=key, position=y_up(anchor.matrix_world.translation),
                       offset=dest.tell() // 12, count=len(points))
            label = anchor.get('label') or anchor.get('roomName')
            if isinstance(label, str) and label.strip():
                row['label'] = label.strip()[:100]
            rows.append(row)
            dest.write(points.astype('<f4').tobytes())
    write_json('pick.json', dict(rooms=rows, units='vertices', format='float32le'))
    print('triangles', kept, flush=True)


if __name__ == '__main__':
    try:
        run()
    except ValueError as exc:
        sys.exit(str(exc))
