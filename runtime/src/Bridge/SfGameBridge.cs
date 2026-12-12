using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Godot;
using MegaCrit.Sts2.Core.Combat;
using MegaCrit.Sts2.Core.Context;
using MegaCrit.Sts2.Core.DevConsole;
using MegaCrit.Sts2.Core.DevConsole.ConsoleCommands;
using MegaCrit.Sts2.Core.Entities.Players;
using MegaCrit.Sts2.Core.Models;
using MegaCrit.Sts2.Core.Nodes.Debug;
using MegaCrit.Sts2.Core.Platform;
using MegaCrit.Sts2.Core.Runs;
using FileAccess = System.IO.FileAccess;

namespace SpireForge.Runtime;

/// <summary>
/// Main-thread file bridge. All mutations use the game's ConsoleCmdGameAction,
/// including singleplayer. Claimed requests are consumed once, even after errors.
/// </summary>
public static class SfGameBridge
{
    internal const int MaxRequestBytes = 16 * 1024;
    internal const int MaxCommandLength = 4096;
    private const int MaxResults = 32;
    private const int RequestsPerPoll = 16;
    private static readonly Stopwatch Clock = Stopwatch.StartNew();
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        IncludeFields = true,
        MaxDepth = 32,
    };
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static SceneTree? _tree;
    private static Session _session = new(null);
    private static long _nextPoll;
    private static bool _polling;
    private static string? _lastIoError;

    public static string BridgeDirectory => Path.Combine(
        Path.GetDirectoryName(typeof(SfGameBridge).Assembly.Location) ?? "", "bridge");

    /// <summary>Read-only readiness check used before claiming the legacy editor grant file.</summary>
    public static bool CanQueueLegacyGrant
    {
        get
        {
            var manager = RunManager.Instance;
            var run = manager?.DebugOnlyGetState();
            if (run == null || manager!.IsCleaningUp)
                return false;
            try
            {
                var commands = ConsoleAccess.Commands();
                return LocalContext.GetMe(run) != null && commands.ContainsKey("sf_bridge")
                    && commands.TryGetValue("sf_grant", out var grant) && grant.IsNetworked;
            }
            catch (Exception)
            {
                return false;
            }
        }
    }

    /// <summary>Install once on the game's SceneTree. Polling and game API access stay on its main thread.</summary>
    public static void InstallPolling(SceneTree tree)
    {
        if (ReferenceEquals(_tree, tree))
            return;
        if (_tree != null && GodotObject.IsInstanceValid(_tree))
            _tree.ProcessFrame -= OnTick;
        _tree = tree;
        tree.ProcessFrame += OnTick;
    }

    private static void OnTick()
    {
        long now = Clock.ElapsedMilliseconds;
        if (_polling || now < _nextPoll)
            return;
        _nextPoll = now + 350;
        _polling = true;
        try
        {
            Session session = CurrentSession();
            Directory.CreateDirectory(Path.Combine(BridgeDirectory, "requests"));
            Directory.CreateDirectory(Path.Combine(BridgeDirectory, "processing"));
            ConsumeRequests(session);
            PublishState(session);
            _lastIoError = null;
        }
        catch (Exception error)
        {
            // Log a persistent IO fault once, while continuing to retry the snapshot next tick.
            string message = error.GetType().Name + ": " + error.Message;
            if (_lastIoError != message)
                Api.SfLog.Error("game bridge polling failed: " + message);
            _lastIoError = message;
        }
        finally
        {
            _polling = false;
        }
    }

    private static Session CurrentSession()
    {
        RunState? run = RunManager.Instance?.DebugOnlyGetState();
        if (!ReferenceEquals(_session.Run, run))
            _session = new Session(run);
        return _session;
    }

    private static void PublishState(Session session)
    {
        var manager = RunManager.Instance;
        bool inRun = session.Run != null && manager is { IsInProgress: true, IsCleaningUp: false };
        Player? local = inRun ? LocalContext.GetMe(session.Run) : null;
        var players = inRun ? session.Run!.Players.Select(player => new
        {
            id = PlayerId(player),
            name = Bounded(PlayerName(player), 256),
            character = Bounded(player.Character.Id.Entry, 256),
            deck = player.Deck.Cards.Select((card, index) => new
            {
                index,
                entry = Bounded(card.Id.Entry, 256),
                title = Bounded(card.Title, 1024),
                upgrades = card.CurrentUpgradeLevel,
            }).ToArray(),
            deck_revision = DeckRevision(player),
        }).ToArray() : [];
        var commands = ConsoleAccess.Commands()
            .Where(pair => !pair.Key.Equals("sf_bridge", StringComparison.OrdinalIgnoreCase))
            .OrderBy(pair => pair.Key, StringComparer.Ordinal)
            .Select(pair => new
            {
                name = Bounded(pair.Key, 128),
                args = Bounded(pair.Value.Args, 1024),
                description = Bounded(pair.Value.Description, 2048),
                networked = pair.Value.IsNetworked,
            }).ToArray();
        WriteAtomic(Path.Combine(BridgeDirectory, "state.json"), JsonSerializer.Serialize(new
        {
            format_version = 1,
            session_id = session.Id,
            updated_at_utc = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            in_run = inRun,
            in_combat = inRun && CombatManager.Instance.IsInProgress,
            local_player_id = local == null ? null : PlayerId(local),
            players,
            commands,
            results = session.Results.ToArray(),
            multiplayer = new
            {
                is_multiplayer = inRun && !manager.IsSingleplayerOrFakeMultiplayer,
                role = inRun ? manager.NetService.Type.ToString() : "None",
            },
        }, JsonOptions));
    }

    private static string PlayerName(Player player)
    {
        try
        {
            return PlatformUtil.GetPlayerNameRaw(RunManager.Instance.NetService.Platform, player.NetId);
        }
        catch (Exception error)
        {
            Api.SfLog.Warn("game bridge player name unavailable: " + error.Message);
            return player.Character.Id.Entry + " " + PlayerId(player);
        }
    }

    private static void ConsumeRequests(Session session)
    {
        foreach (string path in Directory.EnumerateFiles(Path.Combine(BridgeDirectory, "requests"), "*.json")
                     .Where(path => TryRequestId(Path.GetFileNameWithoutExtension(path), out _))
                     .OrderBy(Path.GetFileName, StringComparer.Ordinal)
                     .Take(RequestsPerPoll).ToArray())
        {
            TryRequestId(Path.GetFileNameWithoutExtension(path), out Guid id);
            string? claimed = null;
            bool ownsClaim = false;
            try
            {
                // Verify the file can be read before atomically removing it from the pending directory.
                // Re-read the claimed file, so a producer's intervening atomic replacement is authoritative.
                Exception? readError = null;
                try { ReadBounded(path); }
                catch (InvalidDataException error) { readError = error; }
                claimed = Path.Combine(BridgeDirectory, "processing", id.ToString("D") + ".json");
                bool previousClaim = File.Exists(claimed);
                if (previousClaim)
                    claimed += "." + Guid.NewGuid().ToString("N") + ".duplicate";
                File.Move(path, claimed, overwrite: false);
                ownsClaim = true;
                if (!session.LocalRequests.Add(id))
                    continue;
                if (previousClaim)
                {
                    session.SetResult(id, "unknown", "This request was already claimed; its execution outcome is unknown.");
                    continue;
                }
                if (readError != null)
                    throw readError;
                byte[] requestBytes = ReadBounded(claimed);
                BridgeRequest request = ParseRequest(requestBytes);
                ValidateRequest(request, id, session);
                QueueRequest(session, request, requestBytes);
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
            catch (Exception error)
            {
                // Failed IDs are terminal even when a locked file cannot yet be moved.
                // Later successful claiming only removes that source, without submitting an action.
                if (ownsClaim || session.LocalRequests.Add(id))
                {
                    bool previousClaim = !ownsClaim && claimed != null && File.Exists(claimed);
                    session.SetResult(id, previousClaim ? "unknown" : "failed", previousClaim
                        ? "This request was already claimed; its execution outcome is unknown." : error.Message);
                    Api.SfLog.Error($"game bridge request {id:D}: {error.Message}");
                }
            }
            finally
            {
                if (ownsClaim)
                    DeleteClaimed(claimed!);
            }
        }
    }

    private static bool TryRequestId(string value, out Guid id) =>
        Guid.TryParseExact(value, "D", out id) || Guid.TryParseExact(value, "N", out id);

    private static byte[] ReadBounded(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length > MaxRequestBytes)
            throw new InvalidDataException("Request exceeds 16 KiB.");
        using var output = new MemoryStream();
        byte[] buffer = new byte[1024];
        int count;
        while ((count = stream.Read(buffer, 0, buffer.Length)) > 0)
        {
            if (output.Length + count > MaxRequestBytes)
                throw new InvalidDataException("Request exceeds 16 KiB.");
            output.Write(buffer, 0, count);
        }
        return output.ToArray();
    }

    private static BridgeRequest ParseRequest(byte[] bytes)
    {
        if (bytes.Length > MaxRequestBytes)
            throw new InvalidDataException("Request exceeds 16 KiB.");
        return JsonSerializer.Deserialize<BridgeRequest>(Utf8.GetString(bytes), JsonOptions)
            ?? throw new InvalidDataException("Request JSON is empty.");
    }

    private static void ValidateShape(BridgeRequest request)
    {
        if (request.FormatVersion != 1 || !TryRequestId(request.Id, out _))
            throw new InvalidDataException("Invalid request version or GUID.");
        if (string.IsNullOrEmpty(request.SessionId) || request.SessionId.Length > 128)
            throw new InvalidDataException("Invalid session ID.");
        if (!ulong.TryParse(request.PlayerId, NumberStyles.None, CultureInfo.InvariantCulture, out _))
            throw new InvalidDataException("Invalid player ID.");
        if (string.IsNullOrWhiteSpace(request.Command) || request.Command.EnumerateRunes().Count() > MaxCommandLength
            || request.Command.Any(character => char.IsControl(character) || character is '\u2028' or '\u2029'))
            throw new InvalidDataException("Command must be a single line of 1 to 4096 characters.");
        if (request.CreatedAtUtc.Length > 64 || !DateTimeOffset.TryParse(request.CreatedAtUtc,
                CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out _))
            throw new InvalidDataException("Invalid request timestamp.");
    }

    private static void ValidateRequest(BridgeRequest request, Guid fileId, Session session)
    {
        ValidateShape(request);
        if (Guid.Parse(request.Id) != fileId)
            throw new InvalidDataException("Request ID differs from its filename.");
        if (request.SessionId != session.Id)
            throw new InvalidOperationException("Run session changed. Refresh the game state.");
        var timestamp = DateTimeOffset.Parse(request.CreatedAtUtc, CultureInfo.InvariantCulture);
        var age = DateTimeOffset.UtcNow - timestamp;
        if (age > TimeSpan.FromMinutes(2) || age < -TimeSpan.FromSeconds(15))
            throw new InvalidOperationException("Request expired or its timestamp is in the future.");
        RequireRun(session);
        RequireTarget(session, request.PlayerId);
        RequireCommand(request.Command);
    }

    private static void RequireRun(Session session)
    {
        if (session.Run == null || !ReferenceEquals(RunManager.Instance.DebugOnlyGetState(), session.Run)
            || RunManager.Instance.IsCleaningUp)
            throw new InvalidOperationException("An active run is required.");
    }

    private static Player RequireTarget(Session session, string playerId) =>
        session.Run!.Players.FirstOrDefault(player => PlayerId(player) == playerId)
        ?? throw new InvalidOperationException("The selected player is absent from this run.");

    private static void RequireCommand(string command)
    {
        string name = command.Trim().Split(' ', 2)[0];
        if (name.Equals("sf_bridge", StringComparison.OrdinalIgnoreCase)
            || !ConsoleAccess.Commands().TryGetValue(name.ToLowerInvariant(), out var registered)
            || !registered.IsNetworked)
            throw new InvalidOperationException("Choose a networked command from the current game command catalog.");
    }

    private static void QueueRequest(Session session, BridgeRequest request, byte[]? originalPayload = null)
    {
        RequireRun(session);
        Player owner = LocalContext.GetMe(session.Run)
            ?? throw new InvalidOperationException("The local player is unavailable.");
        // Confirm the outer command exists in the same console used by ConsoleCmdGameAction.
        if (!ConsoleAccess.Commands().ContainsKey("sf_bridge"))
            throw new InvalidOperationException("The sf_bridge console command is unavailable.");
        Guid id = Guid.Parse(request.Id);
        // Preserve admitted UTF-8 bytes. Re-encoding Unicode with JSON escaping can exceed the wire bound.
        byte[] bytes = originalPayload ?? JsonSerializer.SerializeToUtf8Bytes(request, JsonOptions);
        if (bytes.Length > MaxRequestBytes)
            throw new InvalidDataException("Encoded request exceeds 16 KiB.");
        string payload = Convert.ToBase64String(bytes);
        session.SetResult(id, "queued", "Submitted to the game's synchronized action queue.");
        try
        {
            RunManager.Instance.ActionQueueSynchronizer.RequestEnqueue(new ConsoleCmdGameAction(
                owner, "sf_bridge " + payload, CombatManager.Instance.IsInProgress));
        }
        catch (Exception error)
        {
            // A send may have completed before the API threw. Preserve at-most-once intent.
            if (!session.Executions.ContainsKey((owner.NetId, id)))
                session.SetResult(id, "unknown", "Queue submission raised an error; execution outcome is unknown. " + error.Message);
            Api.SfLog.Error($"game bridge request {id:D} queue outcome unknown: {error}");
        }
    }

    /// <summary>Legacy editor grants enter the same synchronized queue. Call on the game's main thread.</summary>
    public static bool QueueLegacyGrant(IEnumerable<string> entries)
    {
        Session session = CurrentSession();
        RequireRun(session);
        Player local = LocalContext.GetMe(session.Run)
            ?? throw new InvalidOperationException("The local player is unavailable.");
        RequireCommand("sf_grant");
        if (!ConsoleAccess.Commands().ContainsKey("sf_bridge"))
            throw new InvalidOperationException("The sf_bridge console command is unavailable.");
        foreach (string entry in entries)
        {
            var request = new BridgeRequest
            {
                FormatVersion = 1,
                Id = Guid.NewGuid().ToString("D"),
                SessionId = session.Id,
                PlayerId = PlayerId(local),
                Command = "sf_grant " + (entry ?? "").Trim().ToUpperInvariant(),
                CreatedAtUtc = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            };
            Guid id = Guid.Parse(request.Id);
            session.LocalRequests.Add(id);
            try
            {
                ValidateRequest(request, id, session);
                QueueRequest(session, request);
            }
            catch (Exception error)
            {
                session.SetResult(id, "failed", error.Message);
                Api.SfLog.Error("legacy game bridge grant failed: " + error.Message);
            }
        }
        return true;
    }

    internal static CmdResult ProcessEnvelope(Player? owner, string[] args)
    {
        try
        {
            if (args.Length != 1 || args[0].Length > ((MaxRequestBytes + 2) / 3) * 4)
                throw new InvalidDataException("Expected one bounded base64 request.");
            BridgeRequest request = ParseRequest(Convert.FromBase64String(args[0]));
            ValidateShape(request);
            Session session = CurrentSession();
            RequireRun(session);
            if (owner == null || !session.Run!.Players.Contains(owner))
                throw new InvalidOperationException("The issuing player is absent from this run.");
            Guid id = Guid.Parse(request.Id);
            var key = (owner.NetId, id);
            if (session.Executions.TryGetValue(key, out Task? previous))
                return new CmdResult(previous, true, "Bridge request already received.");
            // Store before running async code, including commands that complete synchronously.
            var completion = new TaskCompletionSource();
            session.Executions.Add(key, completion.Task);
            bool localRequest = LocalContext.IsMe(owner) && request.SessionId == session.Id
                && session.LocalRequests.Contains(id);
            _ = ExecuteRequest(session, request, id, localRequest, completion);
            return new CmdResult(completion.Task, true, "Executing synchronized bridge request.");
        }
        catch (Exception error)
        {
            Api.SfLog.Error("sf_bridge rejected envelope: " + error.Message);
            return new CmdResult(false, Bounded(error.Message, 2048));
        }
    }

    private static async Task ExecuteRequest(Session session, BridgeRequest request, Guid id,
        bool localRequest, TaskCompletionSource completion)
    {
        if (localRequest)
            session.SetResult(id, "executing", "The synchronized command has started.");
        try
        {
            RequireRun(session);
            Player target = RequireTarget(session, request.PlayerId);
            RequireCommand(request.Command);
            // Deliberately validate the sender's session only before local enqueue. Peer session IDs differ.
            // Queue wait time is also excluded from the two-minute request admission TTL.
            CmdResult result = ConsoleAccess.Console().ProcessNetCommand(target, request.Command.Trim());
            if (result.task != null)
                await result.task;
            if (localRequest)
                session.SetResult(id, result.success ? "completed" : "failed", result.msg);
            if (!result.success)
                Api.SfLog.Error($"sf_bridge request {id:D} failed: {result.msg}");
        }
        catch (Exception error)
        {
            // All peers complete the outer action even when the inner command fails.
            // A failure after partial mutation is terminal and never automatically retried.
            if (localRequest)
                session.SetResult(id, "failed", error.Message);
            Api.SfLog.Error($"sf_bridge request {id:D} failed: {error}");
        }
        finally
        {
            completion.TrySetResult();
        }
    }

    /// <summary>Stable across peers and languages. Full saved card data distinguishes enchantments and saved properties.</summary>
    internal static string DeckRevision(Player player)
    {
        using var data = new MemoryStream();
        using (var writer = new Utf8JsonWriter(data))
        {
            writer.WriteStartArray();
            foreach (CardModel card in player.Deck.Cards)
                WriteCanonical(writer, JsonSerializer.SerializeToElement(card.ToSerializable(), JsonOptions));
            writer.WriteEndArray();
        }
        return Convert.ToHexString(SHA256.HashData(data.ToArray())).ToLowerInvariant();
    }

    private static void WriteCanonical(Utf8JsonWriter writer, JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            writer.WriteStartObject();
            foreach (var property in value.EnumerateObject().OrderBy(property => property.Name, StringComparer.Ordinal))
            {
                writer.WritePropertyName(property.Name);
                WriteCanonical(writer, property.Value);
            }
            writer.WriteEndObject();
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            writer.WriteStartArray();
            foreach (var item in value.EnumerateArray())
                WriteCanonical(writer, item);
            writer.WriteEndArray();
        }
        else
            value.WriteTo(writer);
    }

    private static string PlayerId(Player player) => player.NetId.ToString(CultureInfo.InvariantCulture);
    private static string Bounded(string? text, int length) => (text ?? "").Length <= length
        ? text ?? "" : text![..length];

    private static void WriteAtomic(string path, string json)
    {
        string temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temporary, json, Utf8);
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            DeleteClaimed(temporary);
        }
    }

    private static void DeleteClaimed(string path)
    {
        try { File.Delete(path); }
        catch (Exception error) { Api.SfLog.Error("game bridge file cleanup failed: " + error.Message); }
    }

    private sealed class Session(RunState? run)
    {
        public RunState? Run { get; } = run;
        public string Id { get; } = Guid.NewGuid().ToString("D");
        public HashSet<Guid> LocalRequests { get; } = [];
        public Dictionary<(ulong Owner, Guid Id), Task> Executions { get; } = [];
        public List<BridgeResult> Results { get; } = [];

        public void SetResult(Guid id, string status, string message)
        {
            string key = id.ToString("D");
            Results.RemoveAll(result => result.Id == key);
            Results.Add(new BridgeResult(key, status, Bounded(message, 2048)));
            if (Results.Count > MaxResults)
                Results.RemoveAt(0);
        }
    }

    private sealed record BridgeResult(string Id, string Status, string Message);

    private sealed class BridgeRequest
    {
        public int FormatVersion { get; set; }
        public string Id { get; set; } = "";
        public string SessionId { get; set; } = "";
        public string PlayerId { get; set; } = "";
        public string Command { get; set; } = "";
        public string CreatedAtUtc { get; set; } = "";
    }

    /// <summary>
    /// Compatibility boundary for v0.113.1 private APIs. NDevConsole._Ready includes
    /// ModManager.IsRunningModded() when enabling debug commands. Use that actual catalog.
    /// </summary>
    private static class ConsoleAccess
    {
        private static readonly FieldInfo? ConsoleField = typeof(NDevConsole)
            .GetField("_devConsole", BindingFlags.Instance | BindingFlags.NonPublic);
        private static readonly FieldInfo? CommandsField = typeof(MegaCrit.Sts2.Core.DevConsole.DevConsole)
            .GetField("_commands", BindingFlags.Instance | BindingFlags.NonPublic);
        private static bool _reported;

        public static MegaCrit.Sts2.Core.DevConsole.DevConsole Console()
        {
            if (ConsoleField == null || CommandsField == null)
                throw new MissingFieldException("Game bridge requires NDevConsole._devConsole and DevConsole._commands.");
            var node = NDevConsole.InstanceOrNull
                ?? throw new InvalidOperationException("Game console is still initializing.");
            var console = ConsoleField.GetValue(node) as MegaCrit.Sts2.Core.DevConsole.DevConsole
                ?? throw new InvalidOperationException("Game console is still initializing.");
            if (!_reported)
            {
                Api.SfLog.Info("game bridge bound NDevConsole._devConsole and DevConsole._commands (v0.113.1)");
                _reported = true;
            }
            return console;
        }

        public static IReadOnlyDictionary<string, AbstractConsoleCmd> Commands() =>
            CommandsField?.GetValue(Console()) as IReadOnlyDictionary<string, AbstractConsoleCmd>
            ?? throw new InvalidOperationException("The game command catalog is unavailable.");
    }
}
