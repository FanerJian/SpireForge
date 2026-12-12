using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using Godot;
using HarmonyLib;
using MegaCrit.Sts2.Core.Entities.Cards;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Nodes.Cards;
using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>
/// 卡面动效注入器：把「动态卡图」与「闪光」做成 NCard 上的两层叠加节点。
///
/// 为什么叠层而不改原节点：
///   · 原版 <c>_portrait</c> 会按状态切换材质（模糊预览），直接覆盖材质会破坏其逻辑；
///   · 叠加层天然跟随卡牌的缩放/淡出/对象池复用，卡牌隐藏时零渲染；
///   · 卡包缺动效时完全不建节点，与原版行为逐像素一致。
///
/// 挂点：NCard 的 <c>UpdateVisuals</c> / <c>_Ready</c> / <c>OnReturnedFromPool</c> 后置。
/// 三者覆盖「首次创建」「状态刷新」「池回收再用」三条路径；应用函数幂等，
/// 以 <c>entry + 立绘 + 控件尺寸 + 配置</c> 作为缓存键，值不变时不做任何节点操作。
///
/// 全部动画在 shader 内按 TIME 推进，C# 侧没有逐帧回调，
/// 因此牌堆/图鉴等大量卡牌同屏时也只有 GPU 采样开销。
/// </summary>
public static class SfCardVisualInjector
{
    private const string MotionLayerName = "__SfCardMotion";
    private const string ShineLayerName = "__SfCardShine";
    private const string VignetteLayerName = "__SfCardVignette";
    private const string CustomShineLayerName = "__SfCardCustomShine";
    private const string KeyMeta = "sf_visual_key";

    /// <summary>NCard 的私有立绘节点（场景固定节点，不随卡牌重建）。</summary>
    private static readonly FieldInfo? PortraitField =
        typeof(NCard).GetField("_portrait", BindingFlags.NonPublic | BindingFlags.Instance);

    /// <summary>先古卡专用的满幅立绘节点；与 _portrait 二者按可见性择一（先古卡不显示 _portrait）。</summary>
    private static readonly FieldInfo? AncientPortraitField =
        typeof(NCard).GetField("_ancientPortrait", BindingFlags.NonPublic | BindingFlags.Instance);

    private static Shader? _motionShader;
    private static Shader? _shineShader;
    private static Shader? _vignetteShader;
    private static Texture2D? _whiteTexture;
    private static bool _reportedLayout;

    /// <summary>安装钩子（RuntimeEntry.Load 调用一次）。</summary>
    public static void Install(Harmony harmony)
    {
        if (PortraitField == null)
        {
            SfLog.Error("card visual: NCard._portrait field not found, card visuals disabled");
            return;
        }
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;
        foreach (var name in new[] { "UpdateVisuals", "_Ready", "OnReturnedFromPool" })
        {
            // 按名取唯一重载：GetMethod 在多载时会抛 AmbiguousMatch，这里显式判定
            var candidates = typeof(NCard).GetMethods(flags).Where(m => m.Name == name).ToArray();
            if (candidates.Length != 1)
            {
                SfLog.Warn("card visual: NCard." + name + " has " + candidates.Length
                           + " overload(s), that refresh path is not hooked");
                continue;
            }
            try
            {
                harmony.Patch(candidates[0], postfix: new HarmonyMethod(
                    typeof(SfCardVisualInjector), nameof(AfterRefresh)));
            }
            catch (Exception e)
            {
                SfLog.Warn("card visual: patch NCard." + name + " failed: " + e.Message);
            }
        }
        SfLog.Info("card visual: hooks installed");
    }

    /// <summary>卡牌视觉刷新后的统一入口（Harmony 后置）。任何异常都不得影响出牌流程。</summary>
    private static void AfterRefresh(NCard __instance)
    {
        try
        {
            Apply(__instance);
        }
        catch (Exception e)
        {
            SfLog.Warn("card visual: apply failed: " + e.Message);
        }
    }

    /// <summary>按当前 Model 的 visual 配置同步叠加层（幂等）。</summary>
    private static void Apply(NCard card)
    {
        if (card == null || !GodotObject.IsInstanceValid(card))
        {
            return;
        }
        // 先古卡只显示 _ancientPortrait、普通卡只显示 _portrait：两处都清理，选中可见的那一个承载
        var portraits = new List<Control>(2);
        if (PortraitField?.GetValue(card) is Control normal && GodotObject.IsInstanceValid(normal))
        {
            portraits.Add(normal);
        }
        if (AncientPortraitField?.GetValue(card) is Control ancient && GodotObject.IsInstanceValid(ancient))
        {
            portraits.Add(ancient);
        }
        if (portraits.Count == 0)
        {
            return;
        }
        var host = PickHost(portraits);
        var model = card.Model;
        var visual = model == null ? null : ResolveVisual(model);
        var key = BuildKey(model, visual, host.Size);

        var current = FindLayer(host, MotionLayerName)?.GetMeta(KeyMeta).AsString()
                      ?? FindLayer(host, ShineLayerName)?.GetMeta(KeyMeta).AsString()
                      ?? FindLayer(host, VignetteLayerName)?.GetMeta(KeyMeta).AsString()
                      ?? FindLayer(host, CustomShineLayerName)?.GetMeta(KeyMeta).AsString()
                      ?? "";
        if (current == key)
        {
            return;
        }

        foreach (var portrait in portraits)
        {
            RemoveLayer(portrait, MotionLayerName);
            RemoveLayer(portrait, ShineLayerName);
            RemoveLayer(portrait, VignetteLayerName);
            RemoveLayer(portrait, CustomShineLayerName);
        }

        if (visual == null || model == null)
        {
            return;
        }
        if (visual.Motion is { IsEmpty: false } motion)
        {
            BuildMotionLayer(host, model, motion, key);
        }
        var activeShine = visual.Shine.FindAll(s => !s.IsEmpty);
        if (activeShine.Count > 0)
        {
            BuildShineLayer(host, model, activeShine, key);
        }
    }

    /// <summary>承载动效的立绘节点：优先「可见且有纹理」的那个；都没有时取第一个（布局未就绪）。</summary>
    private static Control PickHost(List<Control> portraits)
    {
        foreach (var portrait in portraits)
        {
            if (portrait.Visible && portrait is TextureRect { Texture: not null })
            {
                return portrait;
            }
        }
        return portraits[0];
    }

    /// <summary>缓存键：定义指纹 + 立绘路径 + 控件尺寸（尺寸变化需要重算 cover 采样窗口）。</summary>
    private static string BuildKey(CardModel? model, SfCardVisual? visual, Vector2 size)
    {
        if (model == null || visual == null || visual.IsEmpty)
        {
            return "";
        }
        var motion = visual.Motion;
        var motionKey = motion == null
            ? "-"
            : string.Join(":", motion.ModeName, motion.Sheet, motion.Columns, motion.Rows,
                motion.FrameCount, motion.FpsSafe, motion.Loop, motion.Speed, motion.Amplitude);
        var shineKey = string.Join(";", visual.Shine.ConvertAll(s => string.Join(":",
            s.KindName, s.Color, s.Color2, s.Intensity, s.Speed, s.Width, s.Angle, s.Scale,
            s.Count, s.Gap, s.Style, s.Blend, s.Code?.Length ?? 0, s.Shader)));
        return $"{model.Id.Entry}|{model.PortraitPath}|{size.X}x{size.Y}|{motionKey}|{shineKey}";
    }

    private static SfCardVisual? ResolveVisual(CardModel model)
    {
        var def = SfCardBase.ResolveDef(model);
        if (def == null && SfVanillaOverride.TryActive(model.Id.Entry, out var overridden))
        {
            def = overridden;
        }
        return def?.Visual is { IsEmpty: false } visual ? visual : null;
    }

    private static TextureRect? FindLayer(Control parent, string name) =>
        parent.GetNodeOrNull<TextureRect>(name);

    /// <summary>
    /// 先摘出树再释放：QueueFree 到帧末才生效，同帧重建同名节点会被 Godot 改名，
    /// 导致下一轮查找失败并无限重建（对象池高频复用时必现）。
    /// </summary>
    private static void RemoveLayer(Control parent, string name)
    {
        var layer = parent.GetNodeOrNull<Control>(name);
        if (layer == null)
        {
            return;
        }
        parent.RemoveChild(layer);
        layer.QueueFree();
    }

    // ------------------------------------------------------------------
    // 动效层
    // ------------------------------------------------------------------

    private static void BuildMotionLayer(Control portrait, CardModel model, SfCardMotion motion, string key)
    {
        var columns = Math.Max(1, motion.Columns);
        var rows = Math.Max(1, motion.Rows);
        var frameCount = motion.FrameCount;

        Texture2D? texture;
        if (motion.IsFrames)
        {
            texture = LoadPackTexture(model, motion.Sheet);
            if (texture == null)
            {
                SfLog.Warn("card visual: frame sheet missing, fallback to static portrait ("
                           + model.Id.Entry + " <- " + motion.Sheet + ")");
                columns = 1;
                rows = 1;
                frameCount = 1;
                texture = LoadPortrait(model);
            }
        }
        else
        {
            columns = 1;
            rows = 1;
            frameCount = 1;
            texture = LoadPortrait(model);
        }
        if (texture == null)
        {
            return;
        }

        var layer = NewLayer(portrait, MotionLayerName, texture);
        layer.SetMeta(KeyMeta, key);
        var material = NewMaterial(ref _motionShader, SfCardVisualShaders.Motion);
        if (material == null)
        {
            return;
        }

        var frameWidth = Math.Max(1, texture.GetWidth() / columns);
        var frameHeight = Math.Max(1, texture.GetHeight() / rows);
        var (scaleX, scaleY) = CoverWindow(layer.Size, frameWidth, frameHeight);

        material.SetShaderParameter("grid", new Vector2(columns, rows));
        material.SetShaderParameter("fps", (float)motion.FpsSafe);
        material.SetShaderParameter("frame_count", (float)frameCount);
        material.SetShaderParameter("loop_frames", motion.Loop);
        material.SetShaderParameter("phase", PhaseOf(model.Id.Entry));
        material.SetShaderParameter("inset", new Vector2(0.5f / frameWidth, 0.5f / frameHeight));
        material.SetShaderParameter("uv_scale", new Vector2(scaleX, scaleY));
        material.SetShaderParameter("uv_offset", new Vector2((1f - scaleX) * 0.5f, (1f - scaleY) * 0.5f));
        material.SetShaderParameter("motion_mode", MotionModeId(motion.ModeName));
        material.SetShaderParameter("motion_speed", (float)motion.Speed);
        material.SetShaderParameter("motion_amp", (float)Math.Clamp(motion.Amplitude, 0m, 0.12m));
        layer.Material = material;

        if (frameCount > 1 && !_reportedLayout)
        {
            _reportedLayout = true;
            SfLog.Info("card visual: frame animation active (e.g. " + model.Id.Entry + " "
                       + columns + "x" + rows + " " + frameCount + "f " + motion.FpsSafe + "fps)");
        }
    }

    /// <summary>
    /// 卡图 cover 采样窗口：控件比例与单帧比例不同时，在帧内取居中可见区域
    /// （等价 CSS object-fit: cover），避免拉伸变形。
    /// </summary>
    private static (float ScaleX, float ScaleY) CoverWindow(Vector2 size, int frameWidth, int frameHeight)
    {
        if (size.X < 1f || size.Y < 1f)
        {
            return (1f, 1f);
        }
        float scale = Mathf.Max(size.X / frameWidth, size.Y / frameHeight);
        var visibleW = Mathf.Min(size.X / (scale * frameWidth), 1f);
        var visibleH = Mathf.Min(size.Y / (scale * frameHeight), 1f);
        // 留 0.5% 余量吸收程序化形变造成的边缘露底
        return (visibleW * 0.995f, visibleH * 0.995f);
    }

    private static int MotionModeId(string mode) => mode switch
    {
        SfCardMotionMode.Breathe => SfCardVisualShaders.ModeBreathe,
        SfCardMotionMode.Drift => SfCardVisualShaders.ModeDrift,
        SfCardMotionMode.Ripple => SfCardVisualShaders.ModeRipple,
        SfCardMotionMode.Sway => SfCardVisualShaders.ModeSway,
        SfCardMotionMode.Pulse => SfCardVisualShaders.ModePulse,
        SfCardMotionMode.Float => SfCardVisualShaders.ModeFloat,
        _ => SfCardVisualShaders.ModeNone,
    };

    // ------------------------------------------------------------------
    // 闪光层
    // ------------------------------------------------------------------

    private static void BuildShineLayer(Control portrait, CardModel model, List<SfCardShine> shine, string key)
    {
        var hasBuiltin = false;
        SfCardShine? vignette = null;
        SfCardShine? custom = null;
        foreach (var s in shine)
        {
            if (s.KindName == SfCardShineKind.Border && (s.Style ?? "").Trim().ToLowerInvariant() == "vignette")
            {
                vignette = s;
            }
            else if (s.KindName == SfCardShineKind.Custom)
            {
                custom = s;
            }
            else
            {
                hasBuiltin = true;
            }
        }

        if (vignette != null)
        {
            BuildVignetteLayer(portrait, vignette, key);
        }

        if (hasBuiltin)
        {
            // 闪光层不需要卡图，但 TextureRect 无纹理时不绘制（shader 也不会跑），
            // 因此挂一张共享的 1×1 白纹理，只作为 UV 载体。
            var layer = NewLayer(portrait, ShineLayerName, WhiteTexture());
            layer.SetMeta(KeyMeta, key);
            var material = NewMaterial(ref _shineShader, SfCardVisualShaders.Shine);
            var aspect = layer.Size.Y > 1f ? layer.Size.X / layer.Size.Y : 1.6f;
            material.SetShaderParameter("aspect", aspect);
            material.SetShaderParameter("phase", PhaseOf(key));
            foreach (var ch in new[] { "sweep", "border", "holo", "sparkle", "aurora", "pulse_wave", "embers", "prism" })
            {
                material.SetShaderParameter(ch, 0f);
            }

            foreach (var s in shine)
            {
                if (s.IsEmpty) continue;
                if (s == vignette || s == custom) continue;
                var intensity = (float)Math.Clamp(s.Intensity, 0m, 1m);
                var speed = Math.Max(0.05f, (float)s.Speed);
                var color = s.Rgb();
                var color2 = s.Rgb2();
                switch (s.KindName)
                {
                    case SfCardShineKind.Sweep:
                        material.SetShaderParameter("sweep", intensity);
                        material.SetShaderParameter("sweep_speed", speed);
                        material.SetShaderParameter("sweep_width",
                            s.Width > 0 ? (float)Math.Clamp(s.Width, 0.02m, 1m) : 0.3f);
                        material.SetShaderParameter("sweep_angle", s.Angle != 0 ? (float)s.Angle : 25f);
                        material.SetShaderParameter("sweep_count", (float)Math.Clamp(s.Count > 0 ? s.Count : 1, 1, 3));
                        material.SetShaderParameter("sweep_gap", (float)Math.Clamp(s.Gap, 0m, 0.8m));
                        if (color != null) material.SetShaderParameter("sweep_color", ToColor(color.Value));
                        break;
                    case SfCardShineKind.Border:
                        material.SetShaderParameter("border", intensity);
                        material.SetShaderParameter("border_speed", speed);
                        material.SetShaderParameter("border_width",
                            s.Width > 0 ? (float)Math.Clamp(s.Width, 0.02m, 0.5m) : 0.1f);
                        if (color != null) material.SetShaderParameter("border_color", ToColor(color.Value));
                        break;
                    case SfCardShineKind.Holo:
                        material.SetShaderParameter("holo", intensity);
                        material.SetShaderParameter("holo_speed", speed);
                        material.SetShaderParameter("holo_scale",
                            s.Scale > 0 ? (float)Math.Clamp(s.Scale, 0.1m, 3m) : 1f);
                        material.SetShaderParameter("holo_custom", color != null ? 1f : 0f);
                        if (color != null) material.SetShaderParameter("holo_color", ToColor(color.Value));
                        if (color2 != null) material.SetShaderParameter("holo_color2", ToColor(color2.Value));
                        var blend = (s.Blend ?? "").Trim().ToLowerInvariant();
                        material.SetShaderParameter("holo_boost", blend == "add" ? 1.45f : blend == "overlay" ? 1.18f : 1f);
                        break;
                    case SfCardShineKind.Sparkle:
                        material.SetShaderParameter("sparkle", intensity);
                        material.SetShaderParameter("sparkle_speed", speed);
                        if (color != null) material.SetShaderParameter("sparkle_color", ToColor(color.Value));
                        break;
                    case SfCardShineKind.Aurora:
                        material.SetShaderParameter("aurora", intensity);
                        material.SetShaderParameter("aurora_speed", speed);
                        material.SetShaderParameter("aurora_scale",
                            s.Scale > 0 ? (float)Math.Clamp(s.Scale, 0.1m, 3m) : 1f);
                        if (color != null) material.SetShaderParameter("aurora_color", ToColor(color.Value));
                        if (color2 != null) material.SetShaderParameter("aurora_color2", ToColor(color2.Value));
                        break;
                    case SfCardShineKind.PulseWave:
                        material.SetShaderParameter("pulse_wave", intensity);
                        material.SetShaderParameter("pulse_wave_speed", speed);
                        material.SetShaderParameter("pulse_wave_width",
                            s.Width > 0 ? (float)Math.Clamp(s.Width, 0.04m, 0.5m) : 0.18f);
                        if (color != null) material.SetShaderParameter("pulse_wave_color", ToColor(color.Value));
                        break;
                    case SfCardShineKind.Embers:
                        material.SetShaderParameter("embers", intensity);
                        material.SetShaderParameter("embers_speed", speed);
                        material.SetShaderParameter("embers_scale",
                            s.Scale > 0 ? (float)Math.Clamp(s.Scale, 0.2m, 3m) : 1f);
                        if (color != null) material.SetShaderParameter("embers_color", ToColor(color.Value));
                        break;
                    case SfCardShineKind.Prism:
                        material.SetShaderParameter("prism", intensity);
                        material.SetShaderParameter("prism_speed", speed);
                        material.SetShaderParameter("prism_width",
                            s.Width > 0 ? (float)Math.Clamp(s.Width, 0.04m, 0.6m) : 0.25f);
                        material.SetShaderParameter("prism_angle", s.Angle != 0 ? (float)s.Angle : 35f);
                        material.SetShaderParameter("prism_scale",
                            s.Scale > 0 ? (float)Math.Clamp(s.Scale, 0.1m, 3m) : 1f);
                        if (color != null) material.SetShaderParameter("prism_color", ToColor(color.Value));
                        if (color2 != null) material.SetShaderParameter("prism_color2", ToColor(color2.Value));
                        break;
                }
            }
            layer.Material = material;
        }

        if (custom != null)
        {
            BuildCustomShineLayer(portrait, model, custom, key);
        }
    }

    private static void BuildVignetteLayer(Control portrait, SfCardShine s, string key)
    {
        var layer = NewLayer(portrait, VignetteLayerName, WhiteTexture());
        layer.SetMeta(KeyMeta, key);
        var material = NewMaterial(ref _vignetteShader, SfCardVisualShaders.Vignette);
        var aspect = layer.Size.Y > 1f ? layer.Size.X / layer.Size.Y : 1.6f;
        material.SetShaderParameter("aspect", aspect);
        material.SetShaderParameter("phase", PhaseOf(key));
        material.SetShaderParameter("intensity", (float)Math.Clamp(s.Intensity, 0m, 1m));
        material.SetShaderParameter("speed", Math.Max(0.05f, (float)s.Speed));
        material.SetShaderParameter("width", s.Width > 0 ? (float)Math.Clamp(s.Width, 0.02m, 0.5m) : 0.12f);
        layer.Material = material;
    }

    private static void BuildCustomShineLayer(Control portrait, CardModel model, SfCardShine s, string key)
    {
        try
        {
            Shader? shader = null;
            if (!string.IsNullOrWhiteSpace(s.Code))
            {
                shader = new Shader { Code = s.Code };
            }
            else if (!string.IsNullOrWhiteSpace(s.Shader))
            {
                var packId = ResolvePackId(model);
                if (packId != null)
                {
                    var path = $"res://{packId}/{s.Shader}";
                    if (ResourceLoader.Exists(path))
                    {
                        shader = ResourceLoader.Load<Shader>(path);
                    }
                }
            }
            if (shader == null) return;
            var layer = NewLayer(portrait, CustomShineLayerName, WhiteTexture());
            layer.SetMeta(KeyMeta, key);
            var material = new ShaderMaterial { Shader = shader };
            var aspect = layer.Size.Y > 1f ? layer.Size.X / layer.Size.Y : 1.6f;
            material.SetShaderParameter("aspect", aspect);
            material.SetShaderParameter("phase", PhaseOf(key));
            material.SetShaderParameter("intensity", (float)Math.Clamp(s.Intensity, 0m, 1m));
            material.SetShaderParameter("speed", Math.Max(0.05f, (float)s.Speed));
            var c1 = s.Rgb();
            var c2 = s.Rgb2();
            if (c1 != null) material.SetShaderParameter("color", ToColor(c1.Value));
            if (c2 != null) material.SetShaderParameter("color2", ToColor(c2.Value));
            layer.Material = material;
        }
        catch (Exception e)
        {
            SfLog.Warn("card visual: custom shader failed (" + model.Id.Entry + "): " + e.Message);
        }
    }

    private static string? ResolvePackId(CardModel model)
    {
        var entry = IdHelper.EntryOfTypeName(model.GetType().Name);
        if (PackLoader.PackOf.TryGetValue(entry, out var own)) return own;
        if (SfVanillaOverride.TryPackOfEntry(model.Id.Entry, out var vanillaPack)) return vanillaPack;
        return null;
    }

    private static Color ToColor((float R, float G, float B) rgb) => new(rgb.R, rgb.G, rgb.B, 1f);

    // ------------------------------------------------------------------
    // 公用
    // ------------------------------------------------------------------

    /// <summary>建立铺满卡图窗口的叠加层（子节点 + 全矩形锚点 + 不拦鼠标）。</summary>
    private static TextureRect NewLayer(Control portrait, string name, Texture2D? texture)
    {
        var layer = new TextureRect
        {
            Name = name,
            Texture = texture,
            MouseFilter = Control.MouseFilterEnum.Ignore,
            ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
            StretchMode = TextureRect.StretchModeEnum.Scale,
            TextureFilter = CanvasItem.TextureFilterEnum.Linear,
        };
        portrait.AddChild(layer);
        layer.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        return layer;
    }

    private static ShaderMaterial NewMaterial(ref Shader? cache, string code)
    {
        cache ??= new Shader { Code = code };
        return new ShaderMaterial { Shader = cache };
    }

    private static Texture2D? LoadPortrait(CardModel model)
    {
        var path = model.PortraitPath;
        return string.IsNullOrEmpty(path) ? null : ResourceLoader.Load<Texture2D>(path);
    }

    /// <summary>图集纹理：res://&lt;packId&gt;/&lt;sheet&gt;（PackLoader.PackOf 提供命名空间）。</summary>
    private static Texture2D? LoadPackTexture(CardModel model, string sheet)
    {
        string entry = IdHelper.EntryOfTypeName(model.GetType().Name);
        string? packId = null;
        if (PackLoader.PackOf.TryGetValue(entry, out var own))
        {
            packId = own;
        }
        else if (SfVanillaOverride.TryPackOfEntry(model.Id.Entry, out var vanillaPack))
        {
            packId = vanillaPack;
        }
        if (packId == null)
        {
            return null;
        }
        var path = $"res://{packId}/{sheet}";
        return ResourceLoader.Exists(path) ? ResourceLoader.Load<Texture2D>(path) : null;
    }

    /// <summary>共享的 1×1 白纹理（闪光层的 UV 载体，全局只需一份）。</summary>
    private static Texture2D WhiteTexture()
    {
        if (_whiteTexture != null)
        {
            return _whiteTexture;
        }
        var image = Image.CreateEmpty(1, 1, false, Image.Format.Rgba8);
        image.Fill(Colors.White);
        _whiteTexture = ImageTexture.CreateFromImage(image);
        return _whiteTexture;
    }

    /// <summary>稳定的 0–1 相位：同一张卡每次加载错开值一致，避免所有卡同步闪。</summary>
    private static float PhaseOf(string seed)
    {
        var hash = 0u;
        foreach (var ch in seed ?? "")
        {
            hash = hash * 31u + ch;
        }
        return hash % 1000u / 1000f;
    }
}
