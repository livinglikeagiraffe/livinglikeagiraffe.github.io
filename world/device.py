"""Where Cycles works. The picture is the same; only the time differs.

Only whole pictures: Cycles 4.2 crashes when it bakes surfaces on Metal.
"""
import os
import sys

import bpy


def use_gpu(scene):
    """Render on this Mac's graphics processor when it has one Cycles can use."""
    if sys.platform != "darwin" or os.environ.get("RIRAGI_DEVICE") == "CPU":
        return False
    preferences = bpy.context.preferences.addons["cycles"].preferences
    try:
        preferences.compute_device_type = "METAL"
    except TypeError:
        return False
    preferences.get_devices()
    for device in preferences.devices:
        device.use = device.type == "METAL"
    if not any(device.use for device in preferences.devices):
        return False
    scene.cycles.device = "GPU"
    scene.cycles.denoising_use_gpu = True
    return True


def on_fastest_device(scene, work):
    """Run `work`, once more on the processor if the graphics one gives up."""
    if use_gpu(scene):
        try:
            return work()
        except RuntimeError as error:
            print("GPU:", error, file=sys.stderr)
    scene.cycles.device = "CPU"
    scene.cycles.denoising_use_gpu = False
    return work()
