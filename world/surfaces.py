"""Classify a Blender material from its active Cycles output."""


def live_shader(socket, groups=()):
    """Follow shader links from the active output, including nested shader groups."""
    for link in socket.links:
        node = link.from_node
        output = link.from_socket
        if node.mute:
            sources = [
                edge.from_socket
                for edge in node.internal_links
                if edge.to_socket == output
            ]
        elif node.type == "GROUP" and node.node_tree:
            end = next(
                (
                    n
                    for n in node.node_tree.nodes
                    if n.type == "GROUP_OUTPUT" and n.is_active_output
                ),
                None,
            )
            if end and any(
                live_shader(s, (*groups, node))
                for s in end.inputs
                if s.identifier == output.identifier
            ):
                return True
            continue
        elif node.type == "GROUP_INPUT" and groups:
            if any(
                live_shader(s, groups[:-1])
                for s in groups[-1].inputs
                if s.identifier == output.identifier
            ):
                return True
            continue
        elif node.type in {"BSDF_GLASS", "BSDF_TRANSPARENT", "BSDF_REFRACTION"}:
            return True
        elif node.type == "BSDF_PRINCIPLED":
            transmission, alpha = (
                node.inputs["Transmission Weight"],
                node.inputs["Alpha"],
            )
            if (
                transmission.is_linked
                or transmission.default_value > 0
                or alpha.is_linked
                or alpha.default_value < 1
            ):
                return True
            continue
        else:
            sources = [
                s for s in node.inputs if s.type == "SHADER" or node.type == "REROUTE"
            ]
        if any(live_shader(s, groups) for s in sources):
            return True
    return False


def surface_kind(material):
    if material and material.use_nodes:
        output = material.node_tree.get_output_node("CYCLES")
        if output:
            surface = output.inputs["Surface"]
            if not surface.is_linked and output.inputs["Volume"].is_linked:
                return "volume"
            if live_shader(surface):
                return "live"
    return "bake"


def beam_profile(material):
    """Recognize transparent emission faded by world height and facing angle."""
    if not material or not material.use_nodes:
        return None

    def source(node, index, kind, operation=None, output=None):
        if node is None or not node.inputs[index].links:
            return None
        link = node.inputs[index].links[0]
        previous = link.from_node
        if previous.type != kind or previous.mute:
            return None
        if operation and previous.operation != operation:
            return None
        if output and link.from_socket.name != output:
            return None
        return previous

    output = material.node_tree.get_output_node('CYCLES')
    mix = source(output, 'Surface', 'MIX_SHADER')
    emission = source(mix, 2, 'EMISSION')
    if not emission or not source(mix, 1, 'BSDF_TRANSPARENT'):
        return None
    factor = source(mix, 0, 'MATH', 'MULTIPLY')
    power = source(factor, 0, 'MATH', 'POWER')
    height = source(factor, 1, 'MAP_RANGE')
    axis = source(height, 0, 'SEPXYZ', output='Z')
    inverse = source(power, 0, 'MATH', 'SUBTRACT')
    layer = source(inverse, 1, 'LAYER_WEIGHT', output='Facing')
    if not layer or layer.inputs[1].is_linked or not source(axis, 0, 'NEW_GEOMETRY', output='Position'):
        return None
    constants = [*emission.inputs[:2], layer.inputs[0], inverse.inputs[0],
                 power.inputs[1], *height.inputs[1:5]]
    if any(socket.is_linked for socket in constants) or inverse.inputs[0].default_value != 1:
        return None
    low, high, start, end = [socket.default_value for socket in height.inputs[1:5]]
    if high <= low or not height.clamp or height.interpolation_type != 'LINEAR':
        return None
    blend = min(.99999, max(.00001, layer.inputs[0].default_value))
    exponent = 2 * blend if blend < .5 else .5 / (1 - blend)
    return [low, high, start, end, exponent * power.inputs[1].default_value,
            *[v * emission.inputs[1].default_value for v in emission.inputs[0].default_value[:3]]]
