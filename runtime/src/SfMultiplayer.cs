using System.Reflection;
using System.Security.Cryptography;
using HarmonyLib;
using MegaCrit.Sts2.Core.Modding;
using SpireForge.Api;

namespace SpireForge.Runtime;

/// <summary>Extends the game's existing gameplay-Mod handshake with interpreted content hashes.</summary>
internal static class SfMultiplayer
{
    private static readonly Dictionary<string, string> AssemblyHashes = new(StringComparer.Ordinal);

    internal static void Install(Harmony harmony)
    {
        harmony.Patch(AccessTools.Method(typeof(ModManager), nameof(ModManager.GetGameplayRelevantModNameList)),
            postfix: new HarmonyMethod(typeof(SfMultiplayer), nameof(AddContentHashes)));
    }

    private static void AddContentHashes(ref List<string>? __result)
    {
        __result ??= [];
        foreach (var pair in PackLoader.ContentHashes.OrderBy(pair => pair.Key, StringComparer.Ordinal))
            __result.Add($"SpireForge/{pair.Key}@{pair.Value}");

        // Extension handlers execute game logic too. Include their actual binary content in the same handshake.
        foreach (var mod in ModManager.GetLoadedMods().OrderBy(mod => mod.manifest?.id, StringComparer.Ordinal))
        {
            if (!(mod.manifest?.affectsGameplay ?? true)) continue;
            foreach (var assembly in mod.assemblies.Where(assembly => !assembly.IsDynamic)
                .OrderBy(assembly => assembly.GetName().Name, StringComparer.Ordinal))
            {
                var path = assembly.Location;
                if (string.IsNullOrEmpty(path)) continue;
                if (!AssemblyHashes.TryGetValue(path, out var digest))
                {
                    using var stream = File.OpenRead(path);
                    digest = Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
                    AssemblyHashes[path] = digest;
                }
                __result.Add($"SpireForge/code/{mod.manifest?.id}/{assembly.GetName().Name}@{digest}");
            }
        }
        __result.Add("SpireForge/debug@" + (RuntimeEntry.DebugChecksEnabled ? "1" : "0"));
        SfLog.Info($"multiplayer content handshake includes {PackLoader.ContentHashes.Count} pack(s)");
    }
}
