"""Small source scenes for the optional integration test, generated locally."""
from pathlib import Path

if __name__ == '__main__':
    import bpy

    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    scene = bpy.context.scene
    scene.render.resolution_x = 128
    scene.render.resolution_y = 96
    scene.render.resolution_percentage = 100
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 1
    scene.camera.data.type = 'ORTHO'
    scene.camera.data.ortho_scale = 8
    scene.camera.data.shift_x = 0.125
    root = bpy.data.objects.new('room', None)
    scene.collection.objects.link(root)
    root.location = (1, 1, 0)
    root['roomId'] = 'atrium'
    root['label'] = '중앙 홀'
    obj = bpy.data.objects['Cube']
    obj.parent = root
    obj['itemId'] = 'seat-1'


    def save(key):
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(key + '.blend').resolve()), compress=False)


    save('ok')
    obj['itemId'] = root['roomId']
    save('conflict')
    obj['itemId'] = 'seat-1'
    scene.camera.data.type = 'PERSP'
    save('camera')
    scene.camera.data.type = 'ORTHO'
    other = bpy.data.objects.new('other', None)
    other['roomId'] = 'atrium'
    scene.collection.objects.link(other)
    save('duplicate')
    bpy.data.objects.remove(other, do_unlink=True)
    image = bpy.data.images.new('file', width=2, height=2)
    image.source = 'FILE'
    image.filepath = '//missing.png'
    image.use_fake_user = True
    save('external')
    bpy.data.images.remove(image)
    tree = bpy.data.node_groups.new('external write', 'CompositorNodeTree')
    scene.compositing_node_group = tree
    tree.nodes.new('CompositorNodeOutputFile')
    save('output')
    bpy.data.texts.new('unrequested document')
    save('text')
