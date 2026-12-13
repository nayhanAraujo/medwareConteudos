using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.Permissions;

namespace MdwConteudos.Api.Modules.StudioDrafts;

[ApiController, Authorize, StudioErrors, Route("api/studio/laudos-flex/conversao")]
[RequirePermission("studio", "visualizar"), RequirePermission("studio", "converter")]
[EnableRateLimiting("studio")]
public sealed class FlexConversionController(IFormulasModelosService models) : ControllerBase
{
    [HttpPost, RequestSizeLimit(StudioJsonImport.MaxBytes)]
    public async Task<IActionResult> Review(FlexConversion.Request request, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        var review = FlexConversion.Convert(request);
        if (review.Json != null)
            StudioJsonImport.Parse(Encoding.UTF8.GetBytes(review.Json), "Conversao Flex.json", await models.ListVariaveisAsync(ct));
        return Ok(review);
    }
}

public static partial class FlexConversion
{
    public sealed record Guide(int Id, string Title);
    public sealed record Entry(string Key, string Value);
    public sealed record Field(int Id, string Type, string Title, string Variable, int? Guide,
        string? Unit, string? Format, Dictionary<string,string> Values, bool Multiple, Entry[] Entries, string[] Functions, string? Click, int X = 0, int Y = 0);
    public sealed record OptionRow(string Title, string Mode, string Response);
    public sealed record Options(int Position, string Title, string First, string Format, OptionRow[] Rows);
    public sealed record NormalRow(string Min, string Max, string Text, string DestMin, string DestMax, bool Extended);
    public sealed record Normal(int Id, string Title, string Origin, string Destination, NormalRow[] Rows, string Variable = "");
    public sealed record Print(bool Rtf, string Text, string Original, bool Readable = true);
    public sealed record Request(Guide[] Guides, Field[] Fields, Normal[] Normals, Options[] Options, Print? Print,
        Dictionary<int,string>? Names = null, Dictionary<string,int>? Links = null, int[]? Exclude = null);
    public sealed record Finding(int? Id, string Status, string Location, string Original, string? Destination, string Effect, string? Source = null, bool Optional = false);
    public sealed record Review(Finding[] Findings, string? Json);

    public static Review Convert(Request request)
    {
        if (request.Fields is null || request.Guides is null || request.Normals is null || request.Options is null ||
            request.Fields.Length > 500 || request.Guides.Length > 100 ||
            request.Fields.Any(f => f is null || f.Variable is null || f.Title is null || f.Entries is null || f.Values is null || f.Functions is null) ||
            request.Print is { Text: null } or { Original: null } ||
            request.Guides.Any(g => g is null || g.Title is null) || request.Options.Any(o => o is null || o.Rows is null || o.Rows.Any(r => r is null)) ||
            request.Options.Select(o => o.Position).Distinct().Count() != request.Options.Length ||
            request.Normals.Any(n => n is null || n.Rows is null || n.Rows.Any(r => r is null)) ||
            request.Fields.Select(f => f.Id).Distinct().Count() != request.Fields.Length ||
            request.Guides.Select(g => g.Id).Distinct().Count() != request.Guides.Length)
            throw new StudioException(400, "Inventário Flex inválido.");

        var findings = new List<Finding>();
        var fields = request.Fields.Where(f => f.Type is not ("GU" or "OPC" or "VN" or "IM")).ToArray();
        var controls = fields.Where(f => f.Type != "FC").ToArray();
        var excluded = request.Exclude?.ToHashSet() ?? [];
        bool Optional(Field f) => f.Type == "LB" && f.Variable.Length == 0 && f.Functions.Length == 0 &&
            string.IsNullOrWhiteSpace(f.Click) && f.Entries.All(e => e.Key is "TXT" or "TIT" or "VAR" or "MV" or "NFONTE" or "TFONTE" or "NEG" or "ITAL");
        var lookup = controls.GroupBy(f => f.Variable, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.ToArray(), StringComparer.OrdinalIgnoreCase);
        var names = new Dictionary<int,string>();
        var used = new HashSet<string>(StringComparer.Ordinal) { "LAUDODESCRITIVO", "MAIN", "ATUALIZAR", "MONTAIMPRESSAO" };
        var dependencies = new Dictionary<int,HashSet<int>>();
        var converted = new Dictionary<int,JsonObject>();
        var json = new JsonArray();
        string Location(Field f) => $"Registro {f.Id + 1} ({f.Type})";
        void Report(Field f, string status, string effect, string? source = null, bool optional = false) =>
            findings.Add(new(f.Id, status, Location(f), f.Variable, names.GetValueOrDefault(f.Id), effect, source, optional));
        string Value(Field f, string key) => f.Values.GetValueOrDefault(key, "");
        bool Numeric(Field f) => Value(f, "TVVARIAVEL") == "T-REAL";
        string Fresh(string prefix)
        {
            var token = prefix;
            for (var i = 2; !used.Add(token); i++)
            {
                var suffix = i.ToString(CultureInfo.InvariantCulture);
                token = prefix[..Math.Min(prefix.Length, 40 - suffix.Length)] + suffix;
            }
            return token;
        }
        foreach (var f in controls)
        {
            var desired = request.Names?.GetValueOrDefault(f.Id);
            var originalToken = f.Variable.ToUpperInvariant();
            if (originalToken.StartsWith("VR_")) originalToken = originalToken[3..];
            var restricted = f.Type is "BTN" or "LB";
            var token = Regex.Replace(originalToken, restricted ? "[^A-Z0-9]" : "[^A-Z0-9_]", "");
            if (token.Length == 0 || !char.IsAsciiLetter(token[0])) token = "CAMPO" + token;
            if (desired is null) names[f.Id] = Fresh(token[..Math.Min(40, token.Length)]);
            else if ((restricted ? ButtonAndLabelName() : Name()).IsMatch(desired) && used.Add(desired)) names[f.Id] = desired;
            else
            {
                names[f.Id] = Fresh("CAMPO");
                Report(f, "pendente", restricted
                    ? "Informe um nome único de até 40 letras maiúsculas e dígitos, começando por letra."
                    : "Informe um nome único de até 40 letras maiúsculas, dígitos e sublinhados, começando por letra.", desired);
            }
            if (originalToken.Length > 0 && names[f.Id] != originalToken)
                Report(f, "adaptado", "Identificador de destino ajustado. As referências usam o nome mostrado na revisão.");
        }
        Field? Resolve(string key)
        {
            if (!lookup.TryGetValue(key, out var matches)) lookup.TryGetValue(key.StartsWith("VR_", StringComparison.OrdinalIgnoreCase) ? key[3..] : "VR_" + key, out matches);
            if (request.Links is not null && request.Links.TryGetValue(key.ToUpperInvariant(), out var id)) return controls.SingleOrDefault(f => f.Id == id && !excluded.Contains(id));
            return matches is { Length: 1 } && !excluded.Contains(matches[0].Id) ? matches[0] : null;
        }

        var guides = request.Guides.Length == 0 ? new[] { new Guide(-1, "Medidas") } : request.Guides;
        if (guides.Any(g => string.IsNullOrWhiteSpace(g.Title) || g.Title.Length > 120))
            findings.Add(new(null, "pendente", "Guias", "", null, "Informe um nome de 1 a 120 caracteres para cada guia no editor Flex."));
        var sectionNames = guides.ToDictionary(g => g.Id, _ => Fresh("GUIA"));
        var normalOutputs = request.Normals.Select(n => Resolve(n.Variable)?.Id).ToHashSet();
        foreach (var guide in guides)
        {
            json.Add(new JsonObject { ["id"] = json.Count + 1, ["nome"] = sectionNames[guide.Id], ["tipo"] = "etiqueta",
                ["descricao"] = guide.Title, ["coluna"] = 1, ["ordem"] = json.Count + 1, ["linha"] = json.Count });
            findings.Add(new(null, "adaptado", $"Guia {guide.Id + 1}", guide.Title, sectionNames[guide.Id], "Posição na guia convertida em ordem de seção."));
            foreach (var f in controls.Where(f => (f.Guide ?? guides[0].Id) == guide.Id)
                .OrderBy(f => f.Y).ThenBy(f => f.X).ThenBy(f => f.Id))
            {
                if (Optional(f))
                {
                    Report(f, excluded.Contains(f.Id) ? "adaptado" : "pendente",
                        excluded.Contains(f.Id) ? "Rótulo independente retirado na revisão." : "Rótulo visual independente pode ser retirado na revisão.",
                        f.Entries.FirstOrDefault(e => e.Key == "TXT")?.Value, true);
                    continue;
                }
                if (f.Type == "LB" && normalOutputs.Contains(f.Id) && f.Functions.Length == 0 &&
                    string.IsNullOrWhiteSpace(f.Click) && f.Entries.All(e => string.IsNullOrWhiteSpace(e.Value) ||
                        e.Key is "VAR" or "TIT" or "MV"))
                {
                    var output = new JsonObject { ["id"] = json.Count + 1, ["nome"] = names[f.Id], ["tipo"] = "label",
                        ["descricao"] = f.Title, ["etiquetaPai"] = sectionNames[guide.Id], ["ordem"] = json.Count + 1,
                        ["linha"] = json.Count, ["coluna"] = 1, ["imprimir"] = true, ["funcao"] = "", ["valorPadrao"] = "" };
                    converted.Add(f.Id, output);
                    json.Add(output);
                    Report(f, "adaptado", "Rótulo vinculado à saída da tabela de normalidade.");
                    continue;
                }
                if (f.Type == "BTN")
                {
                    var source = string.Join("\n", f.Functions);
                    var message = MessageBox().Match(source);
                    var unknown = f.Entries.Any(e => e.Value.Length > 0 && e.Key is not ("VAR" or "TIT" or "TXT" or "MV" or "TFUNCAO"));
                    if (f.Functions.Length != 1 || !message.Success || unknown || PrintMarker().IsMatch(message.Groups[1].Value))
                    {
                        Report(f, "pendente", "Botão sem ação equivalente. Só é aceito MsgBox com uma mensagem literal.", source);
                        continue;
                    }
                    var literal = message.Groups[1].Value.Replace("\"\"", "\"");
                    json.Add(new JsonObject { ["id"] = json.Count + 1, ["nome"] = names[f.Id], ["tipo"] = "botao",
                        ["descricao"] = f.Title, ["etiquetaPai"] = sectionNames[guide.Id], ["ordem"] = json.Count + 1,
                        ["linha"] = json.Count, ["coluna"] = 1, ["imprimir"] = false,
                        ["funcao"] = "alert(" + JsonSerializer.Serialize(literal) + ");" });
                    Report(f, "adaptado", "A mensagem literal será exibida ao clicar no botão.", source);
                    continue;
                }
                if (f.Entries.Any(e => e.Key == "TCLICK") || !string.IsNullOrWhiteSpace(f.Click))
                {
                    Report(f, "pendente", "Evento ou função de ação do desktop sem equivalência.", f.Click ?? string.Join("\n", f.Functions));
                    continue;
                }
                var optionNumber = Value(f, "NOPC");
                var option = int.TryParse(optionNumber, out var index) && index > 0 ? request.Options.SingleOrDefault(o => o.Position == index) : null;
                if (optionNumber is not ("" or "0") && option is null) Report(f, "pendente", "Lista de opções não localizada.", optionNumber);
                if (f.Type is not ("TX" or "CX") || Value(f, "TVVARIAVEL") is not ("T-TXT" or "T-REAL"))
                {
                    Report(f, "pendente", "Controle sem equivalência comprovada.", string.Join("\n", f.Entries.Select(e => $"{e.Key}:{e.Value}")));
                    continue;
                }
                var precision = f.Format is null ? Match.Empty : DecimalFormat().Match(f.Format);
                if (Numeric(f) && !precision.Success) Report(f, "pendente", "Formato numérico sem equivalência comprovada.", f.Format);
                if (f.Unit is null) Report(f, "pendente", "Unidade não localizada.");
                if (f.Variable.Length == 0) Report(f, "pendente", "Campo sem identificador de origem.");
                if (option is not null && option.Rows.Select(r => r.Title).Distinct(StringComparer.Ordinal).Count() != option.Rows.Length)
                    Report(f, "pendente", "Títulos de opções repetidos.");
                var defaultValue = f.Entries.FirstOrDefault(e => e.Key is "VALOR" or "TXT")?.Value ?? "";
                foreach (var entry in f.Entries.Where(e => e.Value.Length > 0 && e.Key is not
                    ("VAR" or "TIT" or "TVVARIAVEL" or "UNIMED" or "FORMAT" or "NOPC" or "TXT" or "VALOR" or "TFUNCAO" or "POS" or "MV" or "SELMULTIPLA")))
                    Report(f, "pendente", "Propriedade de controle sem mapeamento comprovado.", $"{entry.Key}:{entry.Value}");
                var field = new JsonObject
                {
                    ["id"] = json.Count + 1, ["nome"] = names[f.Id], ["descricao"] = f.Title, ["etiquetaPai"] = sectionNames[guide.Id],
                    ["tipo"] = option is null ? (Numeric(f) ? "numero" : "textoCurto") : f.Multiple ? "check" : "combo",
                    ["ordem"] = json.Count + 1, ["linha"] = json.Count, ["coluna"] = 1, ["medida"] = f.Unit,
                    ["valorPadrao"] = defaultValue, ["casasDecimais"] = precision.Success ? precision.Groups[1].Length.ToString(CultureInfo.InvariantCulture) : "",
                    ["funcao"] = "", ["imprimir"] = true, ["geraGrafico"] = false,
                    ["normalidades"] = new JsonArray(), ["referenciaNormalidade"] = new JsonArray()
                };
                if (option is not null)
                {
                    if (option.Rows.Any(row => row.Mode != "default") || option.Format != "00" || option.First != "1" || f.Multiple || Numeric(f))
                        Report(f, "pendente", "Lista com resposta, seleção ou configuração sem equivalência comprovada.", JsonSerializer.Serialize(option));
                    field["opcoes"] = new JsonArray(option.Rows.Select(row => (JsonNode?)JsonValue.Create(row.Title)).ToArray());
                }

                var refs = new HashSet<int>();
                dependencies[f.Id] = refs;
                var actions = fields.Where(a => a.Type == "FC" && a.Variable.Equals(f.Variable, StringComparison.OrdinalIgnoreCase)).ToArray();
                var functions = f.Functions.Concat(actions.SelectMany(a => a.Functions)).ToArray();
                if (functions.Length > 0)
                {
                    var source = string.Join("\n", functions);
                    var expression = functions.Length == 1 && actions.Length <= 1 && actions.All(a => Resolve(a.Variable)?.Id == f.Id) && Numeric(f) ? Arithmetic(source, name =>
                    {
                        if (Resolve(name) is not { } target || !Numeric(target)) return null;
                        refs.Add(target.Id);
                        return $"<<VR_{names[target.Id]}>>";
                    }) : null;
                    if (expression is null) Report(f, "pendente", "Somente atribuição numérica pura a VALOR com referências resolvidas pode ser adaptada.", source);
                    else { field["funcao"] = expression; Report(f, "adaptado", "Atribuição convertida em expressão no próprio campo.", source); }
                }
                converted.Add(f.Id, field);
                json.Add(field);
                Report(f, "preservado", "Campo e identificador de referência incluídos.");
            }
        }
        foreach (var f in fields.Where(f => f.Guide.HasValue && !sectionNames.ContainsKey(f.Guide.Value)))
            Report(f, "pendente", "Guia de origem não localizada.");
        foreach (var function in fields.Where(f => f.Type == "FC" && (Resolve(f.Variable) is null || f.Functions.Length == 0 ||
            f.Entries.Any(e => e.Key is not ("VAR" or "TIT" or "TVVARIAVEL" or "FORMAT" or "TFUNCAO")))))
            Report(function, "pendente", "Registro de função sem vínculo inequívoco ou com propriedades não reconhecidas.", string.Join("\n", function.Functions));
        foreach (var id in excluded.Where(id => !controls.Any(f => f.Id == id && Optional(f))))
            findings.Add(new(id, "pendente", "Exclusão", id.ToString(), null, "A exclusão só é permitida para rótulos independentes."));
        var visited = new HashSet<int>();
        var stack = new HashSet<int>();
        bool Cycle(int id)
        {
            if (stack.Contains(id)) return true;
            if (!visited.Add(id)) return false;
            stack.Add(id);
            var cycle = dependencies.TryGetValue(id, out var refs) && refs.Any(Cycle);
            stack.Remove(id);
            return cycle;
        }
        if (dependencies.Keys.Any(Cycle)) findings.Add(new(null, "pendente", "Funções", "", null, "Há uma dependência circular."));
        foreach (var normal in request.Normals)
        {
            var token = string.IsNullOrWhiteSpace(normal.Variable) ? normal.Title : normal.Variable;
            var location = $"VN no byte {normal.Id}";
            var source = JsonSerializer.Serialize(normal, StudioDocumentEditor.Json);
            var input = Resolve(normal.Origin);
            var output = Resolve(normal.Variable);
            var normalRecords = request.Fields.Where(f => f.Type == "VN" &&
                f.Variable.Equals(normal.Variable, StringComparison.OrdinalIgnoreCase)).ToArray();
            if (input is not null && output is not null && converted.TryGetValue(input.Id, out var numeric) &&
                converted.TryGetValue(output.Id, out var label) && label["tipo"]?.ToString() == "label" &&
                numeric["tipo"]?.ToString() == "numero" && numeric["funcao"]?.ToString() == "" &&
                numeric["casasDecimais"]?.ToString() is "0" or "1" or "2" &&
                request.Normals.Count(n => Resolve(n.Variable)?.Id == output.Id) == 1 &&
                normalRecords is [{ } record] && output.Id < record.Id &&
                record.Entries.All(e => e.Key is "VAR" or "TIT" or "OBJORI" or "OBJDES" or "M/M/NOR") &&
                CompileSimpleNormal(normal, names[input.Id], names[output.Id]) is { } expression)
            {
                label["funcao"] = expression;
                findings.Add(new(output.Id, "adaptado", location, token, names[output.Id],
                    "Faixas na ordem original, com máximo exclusivo e preservação do último resultado quando nenhuma faixa corresponde.", source));
                continue;
            }

            var detail = normal.Rows.Any(row => row.Extended)
                ? "Faixas estendidas e formatação de destino sem equivalência demonstrada."
                : "Tabela de normalidade sem a combinação suportada de entrada numérica e rótulo de saída.";
            findings.Add(new(output?.Id, "pendente", location, token, output is null ? null : names[output.Id], detail, source));
        }
        if (request.Print is { } print && !string.IsNullOrWhiteSpace(print.Original))
        {
            var unsupported = Regex.IsMatch(print.Original, @"\\(?:pict|object|field|bin)(?![a-z])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if (!print.Readable)
                findings.Add(new(null, "pendente", "TMODELO", "Impressão", null, "O leitor não conseguiu extrair o RTF integralmente."));
            else if (unsupported)
                findings.Add(new(null, "pendente", "TMODELO", "Impressão", null, "O modelo inclui imagem, objeto ou integração ativa.", print.Text));
            else if (print.Rtf)
                findings.Add(new(null, "adaptado", "TMODELO", "Impressão", "LAUDODESCRITIVO", "Texto extraído do RTF. Revise a perda de formatação.", print.Text));
            if (PrintMarker().Replace(print.Text, "").Contains("<<", StringComparison.Ordinal))
                findings.Add(new(null, "pendente", "TMODELO", "Impressão", null, "Há um marcador fora da sintaxe de variável reconhecida."));
            var rendered = PrintMarker().Replace(print.Text, marker =>
            {
                var field = Resolve(marker.Groups[1].Value);
                var available = field is not null && json.Any(n => n?["nome"]?.ToString() == names[field.Id] && n?["tipo"]?.ToString() != "botao");
                var key = marker.Groups[1].Value.ToUpperInvariant();
                var native = field is null && !lookup.ContainsKey(key) && !lookup.ContainsKey(key[3..]) &&
                    key is "VR_NOMEPACIENTE" or "VR_NUMEROEXAME" or "VR_DESCRICAOPROCEDIMENTO";
                var destination = available ? $"<<VR_{names[field!.Id]}>>" : native ? $"<<{key}>>" : null;
                findings.Add(new(null, destination is not null ? "adaptado" : "pendente", $"TMODELO, caractere {marker.Index + 1}", marker.Value,
                    destination, destination is not null ? "Variável localizada no destino." : "Variável de impressão indisponível."));
                return destination ?? marker.Value;
            });
            var paragraphs = rendered.ReplaceLineEndings("\n").Split('\n').Select(line =>
                $"<p>{(line.Length == 0 ? "<br>" : System.Net.WebUtility.HtmlEncode(line))}</p>");
            json.Add(new JsonObject { ["id"] = json.Count + 1, ["nome"] = "LAUDODESCRITIVO", ["tipo"] = "textoLongo",
                ["descricao"] = "Laudo", ["coluna"] = -1, ["ordem"] = json.Count + 1, ["linha"] = json.Count,
                ["imprimir"] = true, ["funcao"] = "", ["valorPadrao"] = string.Concat(paragraphs) });
        }
        if (json.Count is 0 or > 500) findings.Add(new(null, "pendente", "Modelo", "", null, "O destino aceita até 500 elementos."));
        return new(findings.ToArray(), findings.Any(f => f.Status == "pendente") ? null : new JsonObject { ["camposScript"] = json }.ToJsonString(StudioDocumentEditor.Json));
    }

    internal static string? CompileSimpleNormal(Normal normal, string inputName, string outputName)
    {
        if (normal.Rows.Length == 0 || !string.IsNullOrWhiteSpace(normal.Destination)) return null;

        var expression = new StringBuilder();
        foreach (var range in normal.Rows)
        {
            if (range.Extended || !string.IsNullOrEmpty(range.DestMin) || !string.IsNullOrEmpty(range.DestMax) ||
                !TryFlexBound(range.Min, out var min) || !TryFlexBound(range.Max, out var max) || min >= max)
                return null;
            var lower = min.ToString("R", CultureInfo.InvariantCulture);
            var upper = max.ToString("R", CultureInfo.InvariantCulture);
            expression.Append($"if (value >= Math.fround({lower}) && value < Math.fround({upper})) return {JsonSerializer.Serialize(range.Text)}; ");
        }
        // O marcador registra a dependência no MVC. Consultar o controle preserva a diferença entre zero e entrada vazia.
        return $"(() => {{ const input = document.getElementById(\"VR_{inputName}\")?.querySelector(moduloScript.seletorCampo); " +
            $"const previous = document.getElementById(\"VR_{outputName}\")?.querySelector(moduloScript.seletorCampo)?.textContent ?? \"\"; " +
            $"if (!input?.value.trim()) return previous; const value = Math.fround(<<VR_{inputName}>>); {expression}return previous; }})()";
    }

    private static bool TryFlexBound(string text, out float value) =>
        float.TryParse(text.Replace(',', '.'), NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out value) && float.IsFinite(value);

    internal static string? Arithmetic(string source, Func<string,string?> resolve)
    {
        var match = Assignment().Match(source);
        if (!match.Success) return null;
        var result = new StringBuilder();
        var remaining = match.Groups[1].Value.Trim();
        var depth = 0;
        var operand = true;
        while (remaining.Length > 0)
        {
            var token = Token().Match(remaining);
            if (!token.Success) return null;
            var word = token.Value;
            remaining = remaining[word.Length..].TrimStart();
            if (operand && word == "(") depth++;
            else if (!operand && word == ")" && depth > 0) depth--;
            else if (operand && word is "+" or "-") { }
            else if (!operand && word is "+" or "-" or "*" or "/") operand = true;
            else if (operand && (char.IsAsciiLetter(word[0]) || word.StartsWith("<<")))
            {
                var mapped = resolve(word.StartsWith("<<") ? word[2..^2].Trim() : word);
                if (mapped is null) return null;
                result.Append(mapped).Append(' ');
                operand = false;
                continue;
            }
            else if (operand && char.IsAsciiDigit(word[0])) operand = false;
            else return null;
            result.Append(word).Append(' ');
        }
        return operand || depth != 0 ? null : result.ToString().TrimEnd();
    }

    [GeneratedRegex(@"\A[A-Z][A-Z0-9_]{0,39}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Name();
    [GeneratedRegex(@"\A[A-Z][A-Z0-9]{0,39}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ButtonAndLabelName();
    [GeneratedRegex(@"^0(?:\.(0{1,8}))?$", RegexOptions.CultureInvariant)]
    private static partial Regex DecimalFormat();
    [GeneratedRegex(@"^\s*VALOR\s*=\s*([^\r\n]+)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Assignment();
    [GeneratedRegex(@"^(?:<<\s*[\p{L}][\p{L}\d_]*\s*>>|[A-Za-z][A-Za-z0-9_]*|(?:0|[1-9][0-9]*)(?:\.[0-9]+)?|[()+*/-])", RegexOptions.CultureInvariant)]
    private static partial Regex Token();
    [GeneratedRegex(@"<<\s*(VR_[\p{L}\d_]+)\s*>>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PrintMarker();
    [GeneratedRegex("^\\s*MsgBox\\s+\"((?:[^\"\\r\\n]|\"\")*)\"\\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex MessageBox();
}
