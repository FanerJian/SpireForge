namespace SpireForge.Runtime;

/// <summary>
/// 卡面动效着色器源码（Godot 4 canvas_item）。
///
/// 两个 shader 分工：
///   Motion —— 贴在卡图窗口上方，负责「显示哪一帧」与程序化微动；
///   Shine  —— 同一位置叠加，负责扫光/边框光/全息/星点（加色混合，不遮文字）。
///
/// 设计约束：
///   · 全部动画在 GPU 上按 TIME 推进，C# 侧零逐帧回调；
///   · 帧采样用 UV 偏移而不是切换纹理，图集只需一张纹理、一次加载；
///   · 每个 uniform 都有安全缺省值，未设置的通道输出 0（加色模式下等于不显示）；
///   · 所有出现/消失都带淡入淡出，没有任何硬切；幅度先收缩采样窗口再位移，边缘不露底。
///
/// 下面的 `SF_*` 常量与编辑器预览共用同一组数：
/// `editor/src/lib/cardVisualTiming.ts` 导出同名同值的常量并换算成 CSS 变量，
/// 由 `editor/scripts/check-card-visual-motion.cjs` 逐项核对，两端漂移会让验证失败。
/// </summary>
internal static class SfCardVisualShaders
{
    /// <summary>运动模式数值（与 shader 的 motion_mode 对齐）。</summary>
    public const int ModeNone = 0;
    public const int ModeBreathe = 1;
    public const int ModeDrift = 2;
    public const int ModeRipple = 3;
    public const int ModeSway = 4;
    public const int ModePulse = 5;
    public const int ModeFloat = 6;

    /// <summary>
    /// 卡图动效。UV 先做 cover 适配（uv_scale/uv_offset 由 C# 按控件与帧比例算好），
    /// 再做程序化形变，最后映射到图集单元格。
    /// </summary>
    public const string Motion = """
shader_type canvas_item;
render_mode unshaded;

// 与 editor/src/lib/cardVisualTiming.ts 的 SHADER_TUNING 逐项对应（检查脚本核对）
const float SF_TAU = 6.2831853;
const float SF_DRIFT_FX = 0.7;
const float SF_DRIFT_FY = 0.53;
const float SF_RIPPLE_FX = 6.0;
const float SF_RIPPLE_FY = 5.0;
const float SF_RIPPLE_T = 2.0;
const float SF_RIPPLE_TY = 0.8;
const float SF_SWAY_FREQ = 0.9;
const float SF_PULSE_RATE = 1.35;
const float SF_FLOAT_FY = 0.75;

// 图集：grid = (列, 行)；frame_count = 有效帧数
uniform vec2 grid = vec2(1.0, 1.0);
uniform float fps = 8.0;
uniform float frame_count = 1.0;
uniform bool loop_frames = true;
uniform float phase = 0.0;
uniform vec2 inset = vec2(0.0);

// cover 适配（帧内归一化坐标的可见窗口）
uniform vec2 uv_scale = vec2(1.0);
uniform vec2 uv_offset = vec2(0.0);

// 程序动画
uniform int motion_mode = 0;
uniform float motion_speed = 0.5;
uniform float motion_amp = 0.02;

void fragment() {
    vec2 uv = UV;
    // phase 让每张卡的微动错开，牌堆里不会所有卡同步呼吸
    float t = TIME * motion_speed + phase * SF_TAU;

    if (motion_mode == 1) {
        // 呼吸：只放大不缩小（k >= 1），永远不会采样到窗口之外
        float k = 1.0 + motion_amp * (0.5 - 0.5 * cos(t));
        uv = (uv - 0.5) / max(k, 0.5) + 0.5;
    } else if (motion_mode == 2) {
        // 漂移：先收缩采样窗口换出位移空间，再走双频利萨如轨迹（轨迹不重复、边缘不露底）
        vec2 d = vec2(sin(t * SF_DRIFT_FX), cos(t * SF_DRIFT_FY)) * motion_amp;
        uv = (uv - 0.5) * (1.0 - 2.0 * motion_amp) + 0.5 + d;
    } else if (motion_mode == 3) {
        // 涟漪：低频正弦扭曲，同样先收缩窗口
        float rt = t * SF_RIPPLE_T;
        vec2 d = vec2(sin(uv.y * SF_RIPPLE_FX + rt), cos(uv.x * SF_RIPPLE_FY + rt * SF_RIPPLE_TY)) * motion_amp;
        uv = (uv - 0.5) * (1.0 - 2.0 * motion_amp) + 0.5 + d;
    } else if (motion_mode == 4) {
        // 摇摆：水平左右往复
        float sx = sin(t * SF_SWAY_FREQ) * motion_amp;
        uv = (uv - 0.5) * (1.0 - 2.0 * motion_amp) + 0.5 + vec2(sx, 0.0);
    } else if (motion_mode == 5) {
        // 脉冲：双拍心跳缩放（只放大不缩小）
        float p = fract(t * SF_PULSE_RATE / SF_TAU);
        float beat = exp(-pow((p - 0.14) * 14.0, 2.0)) + 0.55 * exp(-pow((p - 0.34) * 14.0, 2.0));
        float k = 1.0 + motion_amp * beat;
        uv = (uv - 0.5) / max(k, 0.5) + 0.5;
    } else if (motion_mode == 6) {
        // 悬浮：垂直轻柔上下浮动
        float fy = sin(t * SF_FLOAT_FY) * motion_amp;
        uv = (uv - 0.5) * (1.0 - 2.0 * motion_amp) + 0.5 + vec2(0.0, fy);
    }

    uv = uv_offset + uv * uv_scale;

    float idx = 0.0;
    if (frame_count > 1.0) {
        float f = TIME * fps + phase;
        if (loop_frames) {
            f = mod(f, frame_count);
        } else {
            f = clamp(f, 0.0, frame_count - 1.0);
        }
        idx = floor(f);
    }
    float col = idx - grid.x * floor(idx / grid.x);
    float row = floor(idx / grid.x);

    vec2 inner = clamp(uv, inset, vec2(1.0) - inset);
    vec2 atlas_uv = (vec2(col, row) + inner) / grid;

    vec4 c = texture(TEXTURE, atlas_uv);
    COLOR = vec4(c.rgb, c.a);
}
""";

    /// <summary>
    /// 卡面闪光。加色混合（dst + src），颜色为 0 时不会改变画面，
    /// 因此四种效果共用一个材质槽，只靠 intensity uniform 开关。
    /// </summary>
    public const string Shine = """
shader_type canvas_item;
render_mode blend_add, unshaded;

// 与 editor/src/lib/cardVisualTiming.ts 的 SHADER_TUNING 逐项对应（检查脚本核对）
const float SF_TAU = 6.2831853;
const float SF_SWEEP_CYCLE = 3.2;
const float SF_SWEEP_EDGE = 0.18;
const float SF_BORDER_RATE = 1.8;
const float SF_BORDER_FLOOR = 0.55;
const float SF_HOLO_RATE = 0.09;
const float SF_HOLO_DIR_X = 0.85;
const float SF_HOLO_DIR_Y = 0.55;
const float SF_HOLO_FLOW = 0.55;
const float SF_HOLO_SOFT = 0.35;
const float SF_HOLO_SHEEN_FREQ = 4.0;
const float SF_HOLO_SHEEN_RATE = 0.6;
const float SF_HOLO_SHEEN_PEAK = 0.34;
const float SF_HOLO_SHEEN_FLOOR = 0.55;
const float SF_SPARKLE_GRID = 11.0;
const float SF_SPARKLE_RATE = 0.55;
const float SF_SPARKLE_AMOUNT = 0.88;
const float SF_SPARKLE_FADE_IN = 0.3;
const float SF_SPARKLE_FADE_OUT = 0.7;
const float SF_SPARKLE_ARM = 0.26;
const float SF_SPARKLE_CORE = 0.05;
const float SF_AURORA_RATE = 0.22;
const float SF_AURORA_FREQ = 3.0;
const float SF_PULSE_WAVE_RATE = 0.45;
const float SF_EMBERS_GRID = 9.0;
const float SF_EMBERS_RATE = 0.45;
const float SF_PRISM_RATE = 0.35;

uniform float phase = 0.0;
uniform float aspect = 1.6;

uniform float sweep = 0.0;
uniform vec4 sweep_color : source_color = vec4(1.0, 0.949, 0.78, 1.0);
uniform float sweep_speed = 1.0;
uniform float sweep_width = 0.3;
uniform float sweep_angle = 25.0;
uniform float sweep_count = 1.0;
uniform float sweep_gap = 0.0;

uniform float border = 0.0;
uniform vec4 border_color : source_color = vec4(1.0, 0.8, 0.451, 1.0);
uniform float border_speed = 1.0;
uniform float border_width = 0.10;

uniform float holo = 0.0;
uniform float holo_speed = 1.0;
uniform float holo_scale = 1.0;
uniform float holo_custom = 0.0;
uniform vec4 holo_color : source_color = vec4(1.0, 1.0, 1.0, 1.0);
uniform vec4 holo_color2 : source_color = vec4(0.49, 0.827, 0.988, 1.0);
uniform float holo_boost = 1.0;

uniform float sparkle = 0.0;
uniform vec4 sparkle_color : source_color = vec4(1.0, 0.969, 0.859, 1.0);
uniform float sparkle_speed = 1.0;

uniform float aurora = 0.0;
uniform vec4 aurora_color : source_color = vec4(0.282, 0.941, 0.722, 1.0);
uniform vec4 aurora_color2 : source_color = vec4(0.424, 0.486, 1.0, 1.0);
uniform float aurora_speed = 1.0;
uniform float aurora_scale = 1.0;

uniform float pulse_wave = 0.0;
uniform vec4 pulse_wave_color : source_color = vec4(0.451, 0.824, 1.0, 1.0);
uniform float pulse_wave_speed = 1.0;
uniform float pulse_wave_width = 0.18;

uniform float embers = 0.0;
uniform vec4 embers_color : source_color = vec4(1.0, 0.573, 0.282, 1.0);
uniform float embers_speed = 1.0;
uniform float embers_scale = 1.0;

uniform float prism = 0.0;
uniform vec4 prism_color : source_color = vec4(1.0, 0.494, 0.714, 1.0);
uniform vec4 prism_color2 : source_color = vec4(0.439, 0.894, 1.0, 1.0);
uniform float prism_speed = 1.0;
uniform float prism_width = 0.25;
uniform float prism_angle = 35.0;
uniform float prism_scale = 1.0;

vec3 hue_to_rgb(float h) {
    return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// 升余弦：d = 0 处为 1，d >= 1 处为 0，两端斜率都为 0（比 smoothstep 更软）
float bell(float d) {
    return 0.5 + 0.5 * cos(clamp(d, 0.0, 1.0) * SF_TAU * 0.5);
}

void fragment() {
    vec3 col = vec3(0.0);
    float asp = max(aspect, 0.01);

    if (sweep > 0.0) {
        float a = radians(sweep_angle);
        vec2 dir = normalize(vec2(cos(a), sin(a) / asp));
        float p = dot(UV - 0.5, dir) + 0.5;
        float active_frac = max(0.2, 1.0 - clamp(sweep_gap, 0.0, 0.8));
        float cycle = (SF_SWEEP_CYCLE / max(sweep_speed, 0.01)) / active_frac;
        int cnt = clamp(int(sweep_count + 0.5), 1, 3);
        for (int i = 0; i < 3; i++) {
            if (i >= cnt) { break; }
            float h_raw = fract(TIME / cycle + phase + float(i) / float(cnt));
            if (h_raw <= active_frac) {
                float h = h_raw / active_frac;
                // 光带中心从 -w 走到 1+w：整段在卡外起止，再叠首尾淡入淡出，循环处没有跳变
                float c = mix(-sweep_width, 1.0 + sweep_width, h);
                float band = bell(abs(p - c) / max(sweep_width, 0.001));
                float env = smoothstep(0.0, SF_SWEEP_EDGE, h) * (1.0 - smoothstep(1.0 - SF_SWEEP_EDGE, 1.0, h));
                col += sweep_color.rgb * band * env * sweep;
            }
        }
    }

    if (border > 0.0) {
        // 边缘距离按宽度归一化（预览里换算成像素模糊半径，用的是同一把尺）
        vec2 e = min(UV, vec2(1.0) - UV);
        float edge = min(e.x, e.y / asp);
        float g = bell(edge / max(border_width, 0.001));
        float pulse = 0.5 + 0.5 * cos(TIME * SF_BORDER_RATE * border_speed + phase * SF_TAU);
        col += border_color.rgb * g * border * mix(SF_BORDER_FLOOR, 1.0, pulse);
    }

    if (holo > 0.0) {
        float flow = (UV.x * SF_HOLO_DIR_X + UV.y * SF_HOLO_DIR_Y) * holo_scale * SF_HOLO_FLOW
                   + TIME * SF_HOLO_RATE * holo_speed + phase;
        vec3 base_holo = mix(hue_to_rgb(fract(flow)), vec3(1.0), SF_HOLO_SOFT);
        vec3 dual_holo = mix(holo_color.rgb, holo_color2.rgb, 0.5 + 0.5 * sin(flow * SF_TAU));
        vec3 rainbow = mix(base_holo, dual_holo, holo_custom);
        float sheen = 0.5 + 0.5 * sin((UV.x + UV.y) * SF_HOLO_SHEEN_FREQ - TIME * SF_HOLO_SHEEN_RATE * holo_speed);
        col += rainbow * holo * SF_HOLO_SHEEN_PEAK * holo_boost * mix(SF_HOLO_SHEEN_FLOOR, 1.0, sheen);
    }

    if (sparkle > 0.0) {
        vec2 gp = vec2(UV.x * SF_SPARKLE_GRID, UV.y * SF_SPARKLE_GRID / asp);
        vec2 cell = floor(gp);
        vec2 local = fract(gp) - 0.5;
        // 每个格子有自己的时钟：星点错峰淡入淡出，不会整片同步闪烁。
        // 周期序号取模后再喂给哈希：TIME 会一直增长，不取模会让哈希在大数上丢精度、星点逐渐变成固定图案。
        float t = TIME * sparkle_speed * SF_SPARKLE_RATE + phase * SF_TAU + hash21(cell + 3.7);
        float on = step(SF_SPARKLE_AMOUNT, hash21(cell + mod(floor(t), 512.0) * 17.0));
        float life = fract(t);
        float env = smoothstep(0.0, SF_SPARKLE_FADE_IN, life) * (1.0 - smoothstep(SF_SPARKLE_FADE_OUT, 1.0, life));
        // 十字星芒：两条细长高斯相叠
        float ax = abs(local.x) / SF_SPARKLE_ARM;
        float ay = abs(local.y) / SF_SPARKLE_ARM;
        float cx = abs(local.x) / SF_SPARKLE_CORE;
        float cy = abs(local.y) / SF_SPARKLE_CORE;
        float star = max(exp(-cx * cx - ay * ay), exp(-ax * ax - cy * cy));
        col += sparkle_color.rgb * star * on * env * sparkle;
    }

    if (aurora > 0.0) {
        float at = TIME * aurora_speed * SF_AURORA_RATE * SF_TAU + phase * SF_TAU;
        float wave = sin(UV.x * SF_AURORA_FREQ * aurora_scale + at) * 0.5
                   + cos(UV.x * SF_AURORA_FREQ * 1.6 * aurora_scale - at * 0.7 + UV.y * 2.5) * 0.5;
        float curtain = smoothstep(-0.3, 0.9, wave) * (0.35 + 0.65 * (1.0 - abs(UV.y - 0.45) * 1.2));
        vec3 ac = mix(aurora_color.rgb, aurora_color2.rgb, clamp(0.5 + 0.5 * wave, 0.0, 1.0));
        col += ac * clamp(curtain, 0.0, 1.0) * aurora;
    }

    if (pulse_wave > 0.0) {
        vec2 p = UV - 0.5;
        p.x *= asp;
        float r = length(p);
        float h = fract(TIME * pulse_wave_speed * SF_PULSE_WAVE_RATE + phase);
        float radius = mix(0.04, 0.85, h);
        float ring = bell(abs(r - radius) / max(pulse_wave_width, 0.02));
        float env = smoothstep(0.0, 0.15, h) * (1.0 - smoothstep(0.75, 1.0, h));
        col += pulse_wave_color.rgb * ring * env * pulse_wave;
    }

    if (embers > 0.0) {
        float grid = SF_EMBERS_GRID * clamp(embers_scale, 0.2, 3.0);
        vec2 gp = vec2(UV.x * grid, UV.y * grid / asp);
        float rise = TIME * embers_speed * SF_EMBERS_RATE;
        vec2 shifted = vec2(gp.x + sin(gp.y * 0.6 + rise * 2.0) * 0.35, gp.y + rise * 2.4);
        vec2 cell = floor(shifted);
        vec2 local = fract(shifted) - 0.5;
        float on = step(0.84, hash21(cell + 11.3));
        float life = fract(rise + hash21(cell + 5.1));
        float env = smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.7, 1.0, life));
        float d = length(local) / 0.28;
        float dot_glow = exp(-d * d * 2.2);
        col += embers_color.rgb * dot_glow * on * env * embers * (0.35 + 0.65 * UV.y);
    }

    if (prism > 0.0) {
        float a = radians(prism_angle);
        vec2 dir = vec2(cos(a), sin(a) / asp);
        float p = dot(UV - 0.5, dir) * clamp(prism_scale, 0.1, 3.0) * 1.4 + TIME * prism_speed * SF_PRISM_RATE + phase;
        float f = fract(p);
        float bw = clamp(prism_width, 0.04, 0.6);
        float b1 = bell(abs(f - bw * 0.45) / max(bw * 0.45, 0.01));
        float b2 = bell(abs(f - bw * 0.9) / max(bw * 0.45, 0.01));
        col += (prism_color.rgb * b1 + prism_color2.rgb * b2) * prism;
    }

    COLOR = vec4(col, 1.0);
}
""";

    /// <summary>边缘暗角压暗（普通混合，四周渐变黑色以突出卡面主体）。</summary>
    public const string Vignette = """
shader_type canvas_item;
render_mode unshaded;

const float SF_TAU = 6.2831853;
const float SF_BORDER_RATE = 1.8;
const float SF_BORDER_FLOOR = 0.55;

uniform float phase = 0.0;
uniform float aspect = 1.6;
uniform float intensity = 0.0;
uniform float speed = 1.0;
uniform float width = 0.12;

float bell(float d) {
    return 0.5 + 0.5 * cos(clamp(d, 0.0, 1.0) * SF_TAU * 0.5);
}

void fragment() {
    vec2 e = min(UV, vec2(1.0) - UV);
    float edge = min(e.x, e.y / max(aspect, 0.01));
    float g = bell(edge / max(width, 0.001));
    float pulse = 0.5 + 0.5 * cos(TIME * SF_BORDER_RATE * speed + phase * SF_TAU);
    float a = clamp(g * intensity * mix(SF_BORDER_FLOOR, 1.0, pulse), 0.0, 0.92);
    COLOR = vec4(0.0, 0.0, 0.0, a);
}
""";
}
