shader_type spatial;
render_mode unshaded, cull_back;

uniform sampler2D base_color : source_color, hint_default_white, filter_linear_mipmap;
uniform vec3 tint : source_color = vec3(1.0, 0.827, 0.76);
uniform vec3 shadow : source_color = vec3(0.83, 0.61, 0.64);
uniform vec3 ink : source_color = vec3(0.18, 0.105, 0.21);
uniform vec3 iris : source_color = vec3(0.15, 0.64, 0.68);
uniform vec3 key_view = vec3(-0.6, 0.7, 0.65);
uniform bool illustrated = true;
uniform vec2 blink;
uniform vec2 raise_brow;
uniform vec2 look;
uniform float jaw;
uniform float smile;
uniform float pucker;
varying vec3 sphere;

void vertex() {
	sphere = VERTEX;
	if (illustrated) {
		// Unit sphere, facing +Z. Narrow the jaw, then lift a small nose.
		float chin = 1.0 - smoothstep(-1.0, -0.03, sphere.y);
		VERTEX.x *= 0.83 - 0.23 * chin;
		VERTEX.y -= 0.12 * jaw * chin;
		vec2 nose = (sphere.xy - vec2(0.0, -0.31)) * vec2(11.0, 7.0);
		VERTEX.z = 0.87 * sphere.z + 0.086 * exp(-dot(nose, nose)) * step(0.0, sphere.z);
	}
}

// Negative distances are inside. Use a pixel of feather on ink edges.
float paint(float d) {
	float w = max(0.001, 0.55 * fwidth(d));
	return 1.0 - smoothstep(-w, w, d);
}

vec3 portrait(vec3 skin, vec2 p) {
	bool left = p.x > 0.0;
	float shut = left ? blink.x : blink.y;
	float brow = left ? raise_brow.x : raise_brow.y;
	float x = abs(p.x);
	vec2 cheek = (vec2(x, p.y) - vec2(0.51, -0.29)) * vec2(5.0, 10.0);
	vec3 color = mix(skin, vec3(1.0, 0.26, 0.22), 0.25 * exp(-dot(cheek, cheek)));

	// Lid curves converge on the lash line. Clip iris, pupil and glints together.
	float u = (x - 0.423) / 0.238;
	float arc = max(0.0, 1.0 - u * u);
	float y = p.y + 0.055 - 0.04 * u;
	float upper = arc * mix(0.167, 0.045 * smile - 0.025, shut);
	float lower = arc * mix(-0.144 + 0.032 * smile, 0.045 * smile - 0.025, shut);
	float aperture = max(max(y - upper, lower - y), 0.24 * (abs(u) - 1.0));
	vec2 e = (p - vec2(sign(p.x) * 0.423, -0.055) - look * vec2(0.079, 0.057)) / vec2(0.144, 0.166);
	float r = length(e);
	vec3 eye = mix(iris * 1.34, ink, smoothstep(-0.73, 0.45, e.y));
	eye = mix(eye, ink, max(paint(r - 0.45), smoothstep(0.81, 0.95, r)));
	eye = mix(eye, vec3(1.0), paint(length(e - vec2(-0.32, 0.42)) - 0.205));
	eye = mix(eye, vec3(1.0), paint(length(e - vec2(0.39, -0.52)) - 0.085));
	eye = mix(vec3(1.0, 0.97, 0.965), eye, paint(r - 1.0));
	color = mix(color, eye, paint(aperture) * (1.0 - smoothstep(0.96, 1.0, shut)));
	float lash = max(abs(y - upper) - (0.014 + 0.009 * u), 0.24 * (abs(u) - 1.0));
	float wing = max(abs(y - 0.35 * (u - 1.0)) - 0.023 + 0.1 * (u - 1.0), 0.24 * (1.0 - u));
	float lid = max(abs(y - lower) - 0.005, 0.24 * (abs(u) - 1.0));
	float brow_y = 0.227 + 0.082 * brow - 0.057 * u * u;
	float line = abs(p.y - brow_y) - 0.018 * arc;
	color = mix(color, ink, paint(min(min(lash, wing), min(lid, max(line, abs(u) - 1.0)))));

	float nose = length((p - vec2(0.012, -0.329)) * vec2(0.64, 1.0)) - 0.012;
	color = mix(color, ink, 0.64 * paint(nose));
	float grin = smile * (1.0 - pucker);
	float t = x / (0.16 + 0.093 * grin - 0.085 * pucker);
	float lip = p.y + 0.548 - 0.082 * grin * t * t;
	float curve = max(0.0, 1.0 - t * t);
	float gap = mix(curve, sqrt(curve), pucker) * (0.18 * jaw + 0.032 * pucker);
	lip -= gap * pucker * 0.42;
	float mouth = max(max(lip, -lip - gap), 0.18 * (t - 1.0));
	vec3 inside = mix(ink, vec3(0.77, 0.19, 0.24), paint(lip + 0.61 * gap));
	inside = mix(inside, vec3(1.0), paint(-lip - 0.033 * grin) * smoothstep(0.02, 0.05, gap));
	color = mix(color, ink, paint(mouth - 0.012));
	return mix(color, inside, paint(mouth + 0.003));
}

void fragment() {
	vec3 base = texture(base_color, UV).rgb * tint;
	vec3 n = normalize(NORMAL);
	float band = smoothstep(0.06, 0.12, dot(n, normalize(key_view)));
	vec3 skin = base * mix(shadow, vec3(1.0), band);
	if (illustrated) {
		skin = mix(skin, portrait(skin, sphere.xy), smoothstep(0.24, 0.46, sphere.z));
		skin = mix(ink, skin, smoothstep(0.14, 0.18, dot(n, VIEW)));
	}
	ALBEDO = skin;
}
