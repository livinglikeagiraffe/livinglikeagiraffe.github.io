import json
import os
import sys
from pathlib import Path

import bpy
import source_lights
from model import adopt, apply, apply_web_lights, bootstrap, export_glb, inventory


def load(path):
    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    bpy.ops.wm.open_mainfile(filepath=str(path.resolve()), use_scripts=False)
    for data in [
        *bpy.data.images,
        *bpy.data.libraries,
        *bpy.data.sounds,
        *bpy.data.fonts,
    ]:
        if data.filepath and data.filepath != "<builtin>" and not data.packed_file:
            raise ValueError(f"외부 자원을 패킹하세요: {data.filepath}")
    scenes = [s for s in bpy.data.scenes if s.get("riragiWorld")]
    if not scenes and len(bpy.data.scenes) == 1:
        # A new artist file names its rooms only by collections.
        scenes = list(bpy.data.scenes)
    if len(scenes) != 1:
        raise ValueError("riragiWorld 장면이 하나 필요합니다.")
    bpy.context.window.scene = scenes[0]
    adopt(scenes[0])
    return scenes[0]


def import_world(source, out, request):
    """Store an artist's full file as the editable original, unchanged but tagged."""
    options = json.loads(request.read_text()) if request else {}
    bpy.context.preferences.filepaths.use_scripts_auto_execute = False
    bpy.ops.wm.open_mainfile(filepath=str(source.resolve()), use_scripts=False)
    scenes = [s for s in bpy.data.scenes if s.get("riragiWorld")] or list(bpy.data.scenes)
    if len(scenes) != 1:
        raise ValueError("riragiWorld 장면이 하나 필요합니다.")
    scene = bpy.context.window.scene = scenes[0]
    for name in options.get("remove", []):
        collection = bpy.data.collections[name]
        for obj in list(collection.all_objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(collection)
    adopt(scene, options.get("rooms"))
    bpy.ops.file.pack_all()
    save(out / "source.blend")


def save(path):
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path.resolve()), compress=True)


def run(command, source, out, request=None):
    out.mkdir(parents=True, exist_ok=True)
    if command == "import":
        import_world(source, out, request)
        request = None
        scene = load(out / "source.blend")
    elif command == "bootstrap":
        bpy.ops.wm.open_mainfile(filepath=str(source.resolve()), use_scripts=False)
        scene = bpy.data.scenes["01_Clay_Normal"]
        bpy.context.window.scene = scene
        bootstrap(scene)
        save(out / "source.blend")
    else:
        scene = load(source)
    manifest = inventory(scene)
    manifest["sourceLights"] = source_lights.inventory(scene)
    data = json.loads(request.read_text()) if request else {}
    if request:
        apply(scene, data["items"])
        apply_web_lights(scene, data.get("lights", []))
        source_lights.apply(scene, data.get("sourceLights", []))
        scene["handoff"] = data["handoff"]
    if command == "download":
        save(out / "world.blend")
        inventory(load(out / "world.blend"))
    elif command in {"studio", "publish", "publish-handoff"}:
        from bake import bake, prepare_surfaces

        if command == "publish-handoff":
            save(out / "world.blend")
        from reference import exploration_rig
        exploration_rig(scene)
        if command != 'studio' and scene.camera and scene.camera.data.type == 'ORTHO':
            from plate import publish_geometry, render_band
            # The parent asks for the plan first, then for each band of it.
            if 'band' in data:
                render_band(scene, out, data['band'])
            else:
                publish_geometry(scene, out, manifest['view']['direction'])
            return
        receivers = prepare_surfaces(scene, adaptive=command != "studio")
        from lighten import drop_unseen, face_away

        if command == "studio":
            from studio_lighting import prepare
            prepare(scene, out, receivers)
        else:
            bake(scene, out, receivers)
        drop_unseen(scene)
        view = manifest.get("view")
        if command != "studio" and view:
            face_away(scene, view["direction"])
        export_glb(scene, out / "raw.glb")
    else:
        manifest["handoff"] = scene.get("handoff", "")
        (out / "catalog.json").write_text(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    if os.name != "nt":
        import resource
        # Cycles spends CPU time on every core at once and a slow computer needs
        # more of it. The parent stops a worker that makes no progress; this only
        # ends one whose parent is gone.
        limit = 24 * 3600
        resource.setrlimit(resource.RLIMIT_CPU, (limit, limit + 10))
    cmd, source, out, *extra = sys.argv[1:]
    run(cmd, Path(source), Path(out), Path(extra[0]) if extra else None)
    # bpy embeds native render threads. Exit only after all synchronous writes succeed.
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)
