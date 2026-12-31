extends MeshInstance3D

## Assign the animated mesh with the exported facial blend shapes, even if hidden.
@export var source: MeshInstance3D
@export var demo := false
var elapsed := 0.0

func _ready() -> void:
	# Each instance owns its expression uniforms.
	material_override = material_override.duplicate()
	if not demo and source != null and source.get_blend_shape_count() == 0:
		push_warning("Assign a mesh with facial blend shapes to Source, or enable Demo.")

func _process(delta: float) -> void:
	if demo:
		elapsed += delta
		rotation.y = 0.48 * sin(elapsed)
		apply_channels({
			"eyeBlinkLeft": maxf(0, 1 - 9 * absf(fmod(elapsed, 3) - 1)),
			"eyeBlinkRight": maxf(0, 1 - 9 * absf(fmod(elapsed, 3) - 1.04)),
			"eyeLookOutLeft": maxf(0, sin(elapsed * 2)),
			"eyeLookInRight": maxf(0, sin(elapsed * 2)),
			"browOuterUpRight": 0.5 + 0.5 * cos(elapsed),
			"mouthSmileLeft": 0.5 + 0.5 * sin(elapsed),
			"mouthSmileRight": 0.5 + 0.5 * sin(elapsed),
			"jawOpen": 0.25 + 0.25 * sin(elapsed * 4),
			"mouthPucker": maxf(0, -sin(elapsed))
		})
	elif source != null and source.mesh != null:
		var values := {}
		for i in source.get_blend_shape_count():
			values[source.mesh.get_blend_shape_name(i)] = source.get_blend_shape_value(i)
		apply_channels(values)

func weight(values: Dictionary, key: String) -> float:
	return clampf(values.get(key, 0.0), 0, 1)

func apply_channels(values: Dictionary) -> void:
	var ink := material_override as ShaderMaterial
	var lids := Vector2.ZERO
	var brows := Vector2.ZERO
	var gaze := Vector2.ZERO
	var smile := 0.0
	# Character left is screen right when facing the camera.
	for i in 2:
		var side := "Left" if i == 0 else "Right"
		lids[i] = minf(1, weight(values, "eyeBlink" + side) + 0.45 * weight(values, "eyeSquint" + side))
		brows[i] = maxf(weight(values, "browInnerUp"), weight(values, "browOuterUp" + side))
		gaze.x += (1 - 2 * i) * (weight(values, "eyeLookOut" + side) - weight(values, "eyeLookIn" + side))
		gaze.y += weight(values, "eyeLookUp" + side) - weight(values, "eyeLookDown" + side)
		smile += weight(values, "mouthSmile" + side)
	ink.set_shader_parameter("blink", lids)
	ink.set_shader_parameter("raise_brow", brows)
	ink.set_shader_parameter("look", gaze * 0.5)
	ink.set_shader_parameter("smile", smile * 0.5)
	ink.set_shader_parameter("jaw", weight(values, "jawOpen"))
	ink.set_shader_parameter("pucker", maxf(weight(values, "mouthFunnel"), weight(values, "mouthPucker")))
