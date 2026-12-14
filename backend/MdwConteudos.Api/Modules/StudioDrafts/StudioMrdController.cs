using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using ConversorHtml.Application.Interfaces;
using ConversorHtml.Application.Services;
using MdwConteudos.Api.Modules.Permissions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MdwConteudos.Api.Modules.StudioDrafts;

[ApiController, Authorize, StudioErrors, Route("api/studio/mrd")]
[RequirePermission("studio", "visualizar"), EnableRateLimiting("studio")]
public sealed class StudioMrdController(IPermissionService permissions, IVoiceLaudoService voice) : ControllerBase
{
    // A closed projection keeps raw files, samples, scripts and memo content out of the bridge.
    public sealed record MrdRequest(string Instruction, MrdContext Context);
    public sealed record MrdContext(string Target, MrdSelection Selection, MrdField[] Fields, MrdPage[] Pages, string[] Unknown);
    public sealed record MrdSelection(int Page, int Index, int Row, int Col);
    public sealed record MrdPage(int Number, MrdElement[] Elements);
    public sealed record MrdElement(string Kind, double X, double Y, double Width, double Height, string? Text, string[][]? Cells);
    public sealed record MrdField(string Name, string? Label, string? Unit, string? Group, bool? Measure, bool? InBody);

    [HttpPost("proposal"), RequestSizeLimit(1048576)]
    public async Task<IActionResult> Proposal(MrdRequest request, CancellationToken ct)
    {
        var role = User.FindFirstValue(ClaimTypes.Role) ?? "";
        if (!int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ||
            !(await permissions.HasPermissionAsync(id, role, "studio", "voz", ct) ||
              await permissions.HasPermissionAsync(id, role, "studio", "converter", ct)))
            return Forbid();

        if (!ValidRequest(request)) throw new StudioException(400, "Revise a instrução e a estrutura do impresso.");
        if (voice is not CursorVoiceLaudoService cursor)
            throw new StudioException(503, "A IA do Studio não está configurada para propostas de impressão.");

        JsonElement result;
        try { result = await cursor.ProposeMrdAsync(request, ct); }
        catch (TimeoutException) { throw new StudioException(504, "A IA não respondeu a tempo."); }
        catch (MrdProviderException ex) { throw new StudioException(502, ex.Message); }
        catch (JsonException) { throw new StudioException(502, "A IA retornou uma resposta com formato inválido. Reformule o pedido."); }
        catch (FileNotFoundException) { throw new StudioException(503, "Componente de impressão da IA não instalado no servidor."); }
        catch (System.ComponentModel.Win32Exception) { throw new StudioException(503, "Não foi possível iniciar o processo de IA no servidor."); }
        catch (IOException) { throw new StudioException(502, "Falha de comunicação com o processo de IA."); }
        catch (InvalidOperationException) { throw new StudioException(503, "Confira a configuração e a inicialização da IA do Studio."); }
        if (!ValidProposal(result, request.Context))
            throw new StudioException(422, "A proposta contém operações inválidas. Reformule o pedido.");
        var response = System.Text.Json.Nodes.JsonNode.Parse(result.GetRawText())!.AsObject();
        response["model"] = cursor.ConfiguredModel;
        return Ok(response);
    }

    private static readonly Regex Marker = new(@"^<<VR_[\p{L}0-9_]+>>\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static bool ValidRequest(MrdRequest r)
    {
        if (string.IsNullOrWhiteSpace(r.Instruction) || r.Instruction.Length > 4000 ||
            r.Context is not { Target: "ux" or "flex", Selection: not null, Fields: not null, Pages.Length: > 0, Unknown: not null } c ||
            c.Fields.Any(f => f == null || string.IsNullOrWhiteSpace(f.Name)) ||
            c.Unknown.Any(n => !Marker.IsMatch($"<<{n}>>"))) return false;
        var labels = c.Fields.SelectMany(f => new[] { f.Label, f.Unit }).ToHashSet();
        bool Safe(string? s) => s is null or "" or "[texto fixo]" || labels.Contains(s) || Marker.IsMatch(s);
        var pages = new HashSet<int>();
        return c.Pages.All(p => p?.Elements != null && pages.Add(p.Number) &&
            p.Elements.All(e => e != null && e.Kind is "text" or "memo" or "table" or "other" &&
                double.IsFinite(e.X) && double.IsFinite(e.Y) && double.IsFinite(e.Width) && double.IsFinite(e.Height) &&
                (e.Kind == "text" ? Safe(e.Text) : string.IsNullOrEmpty(e.Text)) &&
                (e.Cells == null || e.Kind == "table" && e.Cells.All(row => row != null && row.All(Safe)))));
    }

    public static bool ValidProposal(JsonElement result, MrdContext context)
    {
        if (result.ValueKind != JsonValueKind.Object ||
            result.EnumerateObject().Any(p => p.Name is not ("summary" or "operations" or "alternatives")) ||
            !result.TryGetProperty("summary", out var summary) || !Text(summary, 2000) ||
            !result.TryGetProperty("operations", out var ops) || ops.ValueKind != JsonValueKind.Array || ops.GetArrayLength() > 200)
            return false;
        var choices = result.TryGetProperty("alternatives", out var alt);
        if (choices && (alt.ValueKind != JsonValueKind.Array || alt.GetArrayLength() > 20 ||
            !alt.EnumerateArray().All(a => Text(a, 1000)))) return false;
        if (ops.GetArrayLength() == 0) return choices && alt.GetArrayLength() > 0;
        if (choices && alt.GetArrayLength() > 0) return false;

        var pages = context.Pages.ToDictionary(p => p.Number, p => p.Elements.Select(e => e.Kind).ToList());
        var names = context.Fields.Select(f => f.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var op in ops.EnumerateArray())
        {
            if (op.ValueKind != JsonValueKind.Object || !op.TryGetProperty("action", out var action) || !Text(action, 12) ||
                !Integer(op, "page", out var number) || !pages.TryGetValue(number, out var elements)) return false;
            var verb = action.GetString();
            bool Only(params string[] keys) => op.EnumerateObject().All(p => p.Name is "action" or "page" or "index" || keys.Contains(p.Name));
            if (verb == "insert")
            {
                if (!Only("value") || !Content(op, names)) return false;
                elements.Add("text");
                continue;
            }
            if (!Integer(op, "index", out var i) || i < 0 || i >= elements.Count || elements[i] == "other") return false;
            bool Position(string key) => Integer(op, key, out var n) && n >= 0;
            bool valid = verb switch
            {
                "set" => Content(op, names) && (elements[i] == "text" && Only("value") ||
                    elements[i] == "table" && Only("value", "row", "col") && Position("row") && Position("col")),
                "style" => Only("bold", "size", "align") && !Only() &&
                    (!op.TryGetProperty("bold", out var b) || b.ValueKind is JsonValueKind.True or JsonValueKind.False) &&
                    (!op.TryGetProperty("align", out var a) || a.ValueKind == JsonValueKind.String && a.GetString() is "left" or "center" or "right") &&
                    Number(op, "size", true),
                "move" => Only("x", "y", "width", "height") && !Only() &&
                    Number(op, "x") && Number(op, "y") && Number(op, "width", true) && Number(op, "height", true),
                "before" or "after" or "duplicate" or "remove" or "up" or "down" =>
                    elements[i] == "table" && Only("axis", "row", "col") && op.TryGetProperty("axis", out var axis) &&
                    axis.ValueKind == JsonValueKind.String && axis.GetString() is "row" or "col" && Position(axis.GetString()!),
                _ => false
            };
            if (!valid) return false;
        }
        return true;
    }

    private static bool Number(JsonElement op, string key, bool positive = false) =>
        !op.TryGetProperty(key, out var v) || v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var n) &&
        double.IsFinite(n) && (!positive || n > 0);

    private static bool Integer(JsonElement op, string key, out int value)
    {
        value = 0;
        return op.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out value);
    }

    private static bool Text(JsonElement v, int max) =>
        v.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(v.GetString()) && v.GetString()!.Length <= max;

    private static bool Content(JsonElement op, HashSet<string> names)
    {
        if (!op.TryGetProperty("value", out var v) || v.ValueKind != JsonValueKind.String) return false;
        var s = v.GetString()!;
        if (s.Length > 1000 || s == "[texto fixo]" || s.IndexOfAny(['\r', '\n', '\0']) >= 0) return false;
        if (Marker.IsMatch(s)) return names.Contains(s[2..^2]);
        if (Marker.IsMatch($"<<{s}>>")) return names.Contains(s);
        return !s.Contains("<<") && !s.Contains(">>");
    }
}
