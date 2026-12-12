using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;

namespace SpireForge.Runtime;

// ---------------------------------------------------------------------------
// 卡面动效（visual）：动态卡图 + 卡面闪光。
// 与卡牌主体解耦：一段 visual 缺失 = 与原版完全一致，不产生任何节点与材质。
// 结构刻意做成「模式 + 效果列表」两段，新增效果只需加一个 kind，不动既有字段。
// ---------------------------------------------------------------------------

/// <summary>卡面动效定义（cards/&lt;id&gt;.json 的 visual 字段）。</summary>
public sealed class SfCardVisual
{
    /// <summary>卡图动态：帧动画或程序化微动；缺省 = 静止卡图（只有闪光）。</summary>
    [JsonPropertyName("motion")]
    public SfCardMotion? Motion { get; set; }

    /// <summary>闪光效果列表，可叠加；kind 见 SfCardShineKind。</summary>
    [JsonPropertyName("shine")]
    public List<SfCardShine> Shine { get; set; } = [];

    /// <summary>没有任何实际内容（编辑器写了空对象）——按无动效处理，省节点。</summary>
    public bool IsEmpty =>
        (Motion == null || Motion.IsEmpty) && Shine.All(s => s.IsEmpty);
}

/// <summary>卡图动态模式名（小写 snake，未知值按静止处理并记一次日志）。</summary>
public static class SfCardMotionMode
{
    /// <summary>静止卡图（不建动图层）。</summary>
    public const string Still = "still";

    /// <summary>序列帧：按 sheet 图集逐帧播放。</summary>
    public const string Frames = "frames";

    /// <summary>呼吸：卡图缓慢放大缩小。</summary>
    public const string Breathe = "breathe";

    /// <summary>漂移：卡图像镜头缓慢平移（水面/云雾感）。</summary>
    public const string Drift = "drift";

    /// <summary>涟漪：卡图细微扭曲波动。</summary>
    public const string Ripple = "ripple";
}

/// <summary>卡图动态定义。</summary>
public sealed class SfCardMotion
{
    /// <summary>模式：still / frames / breathe / drift / ripple，缺省 still。</summary>
    [JsonPropertyName("mode")]
    public string Mode { get; set; } = "";

    /// <summary>序列帧图集（项目相对路径；打包后为 PCK 内 images/cards/…）。
    /// 帧按行优先排列，比例须与卡图窗口一致（编辑器上传时自动裁齐）。</summary>
    [JsonPropertyName("sheet")]
    public string Sheet { get; set; } = "";

    /// <summary>图集列数（frames 模式）。</summary>
    [JsonPropertyName("columns")]
    public int Columns { get; set; } = 1;

    /// <summary>图集行数（frames 模式）。</summary>
    [JsonPropertyName("rows")]
    public int Rows { get; set; } = 1;

    /// <summary>总帧数（frames 模式）；0 或越界时按 columns×rows 收敛。</summary>
    [JsonPropertyName("frames")]
    public int Frames { get; set; }

    /// <summary>播放帧率（frames 模式）。</summary>
    [JsonPropertyName("fps")]
    public decimal Fps { get; set; } = 8;

    /// <summary>是否循环播放（frames 模式）；false 停在最后一帧。</summary>
    [JsonPropertyName("loop")]
    public bool Loop { get; set; } = true;

    /// <summary>程序动画速度倍率（breathe/drift/ripple）。</summary>
    [JsonPropertyName("speed")]
    public decimal Speed { get; set; } = 0.5m;

    /// <summary>程序动画幅度（0–0.1 之间的比例；越大越明显）。</summary>
    [JsonPropertyName("amplitude")]
    public decimal Amplitude { get; set; } = 0.02m;

    /// <summary>解析后的模式（小写）；空串按 still。</summary>
    [JsonIgnore]
    public string ModeName => (Mode ?? "").Trim().ToLowerInvariant();

    [JsonIgnore]
    public bool IsFrames => ModeName == SfCardMotionMode.Frames && !string.IsNullOrWhiteSpace(Sheet);

    [JsonIgnore]
    public bool IsProcedural => ModeName is SfCardMotionMode.Breathe or SfCardMotionMode.Drift or SfCardMotionMode.Ripple;

    [JsonIgnore]
    public int FrameCount
    {
        get
        {
            // 图集容量即帧数上限：越界帧会采到空白，宁可少放不可错帧
            var capacity = System.Math.Max(1, Columns * Rows);
            return Frames > 0 ? System.Math.Min(Frames, capacity) : capacity;
        }
    }

    /// <summary>播放帧率的有效值（0/负值按 8 处理，避免除零导致卡图冻结）。</summary>
    [JsonIgnore]
    public decimal FpsSafe => Fps > 0 ? System.Math.Min(Fps, 60) : 8;

    [JsonIgnore]
    public bool IsEmpty => !IsFrames && !IsProcedural;
}

/// <summary>闪光效果种类名（小写 snake）。</summary>
public static class SfCardShineKind
{
    /// <summary>斜向扫光：一道高光定期掠过卡面。</summary>
    public const string Sweep = "sweep";

    /// <summary>边框呼吸光：沿卡图窗口四周脉冲发光。</summary>
    public const string Border = "border";

    /// <summary>全息薄膜：彩虹色随时间流动。</summary>
    public const string Holo = "holo";

    /// <summary>星点闪粉：随机位置闪烁的细碎光点。</summary>
    public const string Sparkle = "sparkle";
}

/// <summary>单个闪光效果。通用字段只有颜色/强度/速度，其余按 kind 取用。</summary>
public sealed class SfCardShine
{
    /// <summary>sweep / border / holo / sparkle；未知值忽略。</summary>
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = "";

    /// <summary>颜色 #rrggbb 或 #aarrggbb；缺省按 effect 内置默认色。</summary>
    [JsonPropertyName("color")]
    public string Color { get; set; } = "";

    /// <summary>强度 0–1（整体亮度）。</summary>
    [JsonPropertyName("intensity")]
    public decimal Intensity { get; set; } = 0.5m;

    /// <summary>速度倍率（1 = 内置节奏）。</summary>
    [JsonPropertyName("speed")]
    public decimal Speed { get; set; } = 1m;

    /// <summary>光带/边缘宽度（0–1）。</summary>
    [JsonPropertyName("width")]
    public decimal Width { get; set; } = 0m;

    /// <summary>扫光角度（度）。</summary>
    [JsonPropertyName("angle")]
    public decimal Angle { get; set; } = 0m;

    /// <summary>全息色带密度（0.1–3）。</summary>
    [JsonPropertyName("scale")]
    public decimal Scale { get; set; } = 0m;

    [JsonIgnore]
    public string KindName => (Kind ?? "").Trim().ToLowerInvariant();

    [JsonIgnore]
    public bool IsEmpty => Intensity <= 0 || !(KindName is
        SfCardShineKind.Sweep or SfCardShineKind.Border or SfCardShineKind.Holo or SfCardShineKind.Sparkle);

    /// <summary>#rrggbb / #aarrggbb → Godot 颜色分量（解析失败返回 null，调用方用内置默认色）。</summary>
    public (float R, float G, float B)? Rgb()
    {
        var s = (Color ?? "").Trim().TrimStart('#');
        if (s.Length != 6 && s.Length != 8)
        {
            return null;
        }
        if (!uint.TryParse(s, System.Globalization.NumberStyles.HexNumber,
                System.Globalization.CultureInfo.InvariantCulture, out var v))
        {
            return null;
        }
        // 8 位取后 6 位（alpha 不进颜色：强度由 intensity 控制）
        float r = ((v >> 16) & 0xFF) / 255f, g = ((v >> 8) & 0xFF) / 255f, b = (v & 0xFF) / 255f;
        return (r, g, b);
    }
}
