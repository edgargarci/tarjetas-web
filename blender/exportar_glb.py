"""Exporta la escena de tarjetas a public/models/escena.glb + escena.json.

Uso: abre el .blend en Blender, ve a la pestaña Scripting, abre este archivo y pulsa Run Script.
La ruta de salida es relativa a este archivo (../public/models).

Qué hace:
- Convierte el atributo "surco" de los chips en color de vértice (Chip_Color), porque glTF
  no entiende el material procedural Plata_Chip.
- Pone temporalmente el material Plata_Chip_WEB en los chips para exportar y luego restaura el original.
- Exporta con animación muestreada por fotograma, así que se incluyen la flotación de las
  tarjetas y la deriva de la cámara (modificadores de curva).
- Guarda en escena.json lo que glTF no lleva: la lente por fotograma, las luces de área y el World.
"""
import bpy, json, os
from mathutils import Vector

def _ruta_script():
    # Desde el editor de texto de Blender, __file__ no siempre es la ruta real del archivo.
    space = getattr(bpy.context, "space_data", None)
    texto = getattr(space, "text", None)
    if texto and texto.filepath:
        return bpy.path.abspath(texto.filepath)
    return __file__


OUT_DIR = os.path.normpath(os.path.join(os.path.dirname(_ruta_script()), "..", "public", "models"))
CHIPS = ["Chip", "Chip_Bsmart", "Chip_Clasica", "Chip_Oro"]
COLOR_A = (0.78, 0.78, 0.77)  # plata
COLOR_B = (0.25, 0.25, 0.26)  # surco oscuro

sc = bpy.context.scene


def preparar_chips():
    for nm in CHIPS:
        me = bpy.data.objects[nm].data
        at = me.attributes.get("surco")
        if not at:
            continue
        if "Chip_Color" in me.color_attributes:
            me.color_attributes.remove(me.color_attributes["Chip_Color"])
        ca = me.color_attributes.new("Chip_Color", "FLOAT_COLOR", at.domain)
        for i, d in enumerate(at.data):
            v = d.value
            ca.data[i].color = tuple(a + (b - a) * v for a, b in zip(COLOR_A, COLOR_B)) + (1.0,)
    mw = bpy.data.materials.get("Plata_Chip_WEB") or bpy.data.materials.new("Plata_Chip_WEB")
    mw.use_nodes = True
    mw.use_fake_user = True
    nt = mw.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Chip_Color"
    nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.25
    return mw


def exportar():
    os.makedirs(OUT_DIR, exist_ok=True)
    web = preparar_chips()
    originales = {}
    frame = sc.frame_current
    try:
        for nm in CHIPS:
            o = bpy.data.objects[nm]
            originales[nm] = [s.material for s in o.material_slots]
            for s in o.material_slots:
                s.material = web
        bpy.ops.export_scene.gltf(
            filepath=os.path.join(OUT_DIR, "escena.glb"), export_format="GLB",
            use_visible=True, use_renderable=True, export_apply=True,
            export_cameras=True, export_lights=False,
            export_animations=True, export_animation_mode="SCENE", export_force_sampling=True,
            export_frame_range=True, export_frame_step=1, export_optimize_animation_size=True,
            export_vertex_color="MATERIAL",
            export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
            export_image_format="AUTO", export_yup=True, export_extras=False)
    finally:
        for nm, mats in originales.items():
            for s, m in zip(bpy.data.objects[nm].material_slots, mats):
                s.material = m

    cam = bpy.data.objects["Camara_Render"]
    lens, focus = [], []
    for f in range(sc.frame_start, sc.frame_end + 1):
        sc.frame_set(f)
        lens.append(round(cam.data.lens, 4))
        focus.append(round(cam.data.dof.focus_distance, 4))
    sc.frame_set(frame)

    def yup(v):
        return [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]

    luces = []
    for o in bpy.data.objects:
        if o.type != "LIGHT" or o.hide_render:
            continue
        m = o.matrix_world
        d = o.data
        adelante = (m.to_3x3() @ Vector((0, 0, -1))).normalized()
        arriba = (m.to_3x3() @ Vector((0, 1, 0))).normalized()
        luces.append({
            "name": o.name, "type": d.type, "position": yup(m.translation),
            "target": yup(m.translation + adelante * 10), "up": yup(arriba),
            "width": round(d.size * m.to_scale().x, 3),
            "height": round(getattr(d, "size_y", d.size) * m.to_scale().y, 3),
            "watts": d.energy, "color": [round(c, 4) for c in d.color]})

    datos = {
        "fps": sc.render.fps, "frameStart": sc.frame_start, "frameEnd": sc.frame_end,
        "camera": cam.name, "sensorWidth": cam.data.sensor_width, "lens": lens,
        "focusDistance": focus, "fstop": cam.data.dof.aperture_fstop,
        "resolution": [sc.render.resolution_x, sc.render.resolution_y], "lights": luces,
        "world": {"strength": 0.35, "ramp": [[0.45, [0.02, 0.02, 0.025]], [0.75, [0.6, 0.62, 0.66]]]},
    }
    with open(os.path.join(OUT_DIR, "escena.json"), "w") as fh:
        json.dump(datos, fh)
    print("Exportado en", OUT_DIR)


exportar()
