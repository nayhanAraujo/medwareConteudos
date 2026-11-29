using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using MdwConteudos.Api.Modules.FormulasModelos;

namespace MdwConteudos.Api.Modules.StudioDrafts;

public sealed record NormalityRange(string Sexo, decimal? Min, decimal? Max, string? Classe = null);
public sealed record StudioNormality(string Origem, string Formato, int? Referencia, List<NormalityRange>? Faixas, string? Comentario);
public sealed class ReferenceRange
{
    public int CodVariavel { get; set; }
    public int Referencia { get; set; }
    public string? Titulo { get; set; }
    public int? Ano { get; set; }
    public string? Sexo { get; set; }
    [System.Text.Json.Serialization.JsonPropertyName("min")] public decimal? ValorMin { get; set; }
    [System.Text.Json.Serialization.JsonPropertyName("max")] public decimal? ValorMax { get; set; }
    public string? Nota { get; set; }
    public string? Classe { get; set; }
    public int? IdadeMin { get; set; }
    public int? IdadeMax { get; set; }
}

public static class StudioNormalities
{
    public static Dictionary<int, JsonElement> Read(string? json) =>
        JsonSerializer.Deserialize<Dictionary<int, JsonElement>>(json ?? "{}") ?? [];
    public static StudioNormality? Choice(JsonElement value) =>
        value.ValueKind == JsonValueKind.Object ? value.Deserialize<StudioNormality>(StudioDocumentEditor.Json) : null;
    public static string? Legacy(JsonElement value) => value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    public static StudioNormality Resolve(StudioNormality choice, IReadOnlyList<ReferenceRange>? references)
    {
        if (choice.Origem == "referencia")
        {
            if (choice.Formato is not ("faixas" or "classes" or "comentario"))
                throw new StudioException(400, "Formato de referência inválido.");
            var matching = references?.Where(r => r.Referencia == choice.Referencia).ToList() ?? [];
            if (matching.Count == 0) throw new StudioException(409, "A referência deixou de estar disponível para esta medida.");
            var rows = matching.Where(r => choice.Formato=="comentario" ? !string.IsNullOrWhiteSpace(r.Nota) :
                r.Nota==null && (choice.Formato == "classes") == !string.IsNullOrWhiteSpace(r.Classe)).ToList();
            if (rows.Any(r => r.IdadeMin > 0 || r.IdadeMax > 0))
                throw new StudioException(400, "Esta referência distingue idades. Escolha uma referência compatível com o modelo.");
            choice = choice.Formato=="comentario"
                ? choice with { Faixas=[], Comentario=string.Join("\n",rows.Select(r=>$"{r.Sexo ?? "A"}: {r.Nota}")) }
                : choice with { Faixas = rows.Select(r => new NormalityRange(string.IsNullOrWhiteSpace(r.Sexo) ? "A" : r.Sexo.Trim().ToUpperInvariant(), r.ValorMin, r.ValorMax, r.Classe)).ToList(), Comentario = null };
        }
        else if (choice.Origem != "personalizada" || choice.Referencia != null)
            throw new StudioException(400, "Origem da normalidade inválida.");
        if (choice.Formato is not ("faixas" or "classes" or "mista" or "comentario") || choice.Comentario?.Length > 2048)
            throw new StudioException(400, "Formato ou comentário inválido.");
        var ranges = choice.Faixas ?? [];
        if (choice.Formato == "comentario")
        {
            if (ranges.Count != 0 || string.IsNullOrWhiteSpace(choice.Comentario)) throw new StudioException(400, "Informe o comentário.");
            return choice;
        }
        if (ranges.Count is < 1 or > 64) throw new StudioException(400, "Informe de uma a 64 faixas disponíveis para este formato.");
        foreach (var r in ranges)
        {
            if (r is null || r.Sexo is not ("A" or "M" or "F") || (r.Min == null && r.Max == null) || r.Min > r.Max ||
                (choice.Formato != "mista" && (choice.Formato == "classes") != !string.IsNullOrWhiteSpace(r.Classe)) || r.Classe?.Length > 120)
                throw new StudioException(400, "Confira a população, os limites e o nome de cada classe.");
        }
        for (var i = 0; i < ranges.Count; i++)
        {
            var a = ranges[i];
            foreach (var b in ranges.Skip(i + 1))
            {
                if (a.Sexo != b.Sexo && a.Sexo != "A" && b.Sexo != "A") continue;
                var classified = !string.IsNullOrWhiteSpace(a.Classe);
                if (classified != !string.IsNullOrWhiteSpace(b.Classe)) continue;
                if (!classified || !(a.Max < b.Min || b.Max < a.Min))
                    throw new StudioException(400, "Existem faixas incompatíveis para a mesma população.");
            }
        }
        return choice;
    }

    public static string Describe(StudioNormality value) => string.Join("; ", (value.Faixas ?? [])
        .Select(r => $"{r.Sexo}: {r.Min?.ToString(CultureInfo.InvariantCulture) ?? "…"} a {r.Max?.ToString(CultureInfo.InvariantCulture) ?? "…"} {r.Classe}".TrimEnd())
        .Append(value.Comentario ?? "").Where(s => s.Length > 0));

    public static void WriteJson(JsonObject field, StudioNormality value)
    {
        var ranges = new JsonArray();
        var classes = new JsonArray();
        foreach (var r in value.Faixas ?? [])
        {
            var node = new JsonObject { ["sexo"] = r.Sexo, ["valorMin"] = r.Min?.ToString(CultureInfo.InvariantCulture),
                ["valorMax"] = r.Max?.ToString(CultureInfo.InvariantCulture), ["unidadeMedida"] = field["medida"]?.DeepClone() };
            if (string.IsNullOrWhiteSpace(r.Classe))
                ranges.Add(node);
            else
            {
                node["descricao"] = r.Classe;
                node["cor"] = Infrastructure.NormalidadeZonas.MapColor(r.Classe);
                classes.Add(node);
            }
        }
        field["referenciaNormalidade"] = ranges;
        field["normalidades"] = classes;
        field.Remove("normalidade"); field.Remove("classificacoes");
        if (value.Comentario is null) field.Remove("comentario"); else field["comentario"] = value.Comentario;
    }
}
