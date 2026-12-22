"""Record the original camera framing for the visitor."""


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
