using System.Text.Json;
using ConversorHtml.Application.Services;
using MdwConteudos.Api.Modules.FormulasModelos;

namespace MdwConteudos.Api.Modules.StudioDrafts;

public static class StudioDocumentEditor
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public static T Copy<T>(T value) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value, Json), Json)!;
    public static string Token() => Guid.NewGuid().ToString();
    public static string Title(string value) => !string.IsNullOrWhiteSpace(value) && value.Trim().Length <= 120 ? value.Trim() : throw new StudioException(400, "Informe um nome de até 120 caracteres.");
    public static StudioDocument Apply(StudioDocument original, DraftCommand command, IReadOnlyList<VariavelOpcao> catalog)
    {
        if (original.ImportedJson is not null && command.Type == "importSections") throw new StudioException(400, "Importação por imagem não pode ser mesclada a este JSON.");
        if (original.ImportedJson is not null && command.Type == "editItem" && (command.Payload.TryGetProperty("normality", out _) || command.Payload.TryGetProperty("chart", out _)))
            throw new StudioException(400, "As configurações importadas são somente leitura. É permitido apenas associar a medida.");
        var doc = Copy(original);
        var p = command.Payload;
        string Text(string key) => p.GetProperty(key).GetString() ?? "";
        StudioSection Section(string key = "sectionId") => doc.Secoes.FirstOrDefault(s => s.Id == Text(key)) ?? throw new StudioException(400, "Seção não encontrada.");
        switch (command.Type)
        {
            case "batch":
                var batch = p.GetProperty("commands").Deserialize<List<DraftCommand>>(Json) ?? [];
                if (batch.Count is < 1 or > 20 || batch.Any(c => c.Type is not ("rename" or "createSection" or "editSection" or "addMeasures" or "moveItem"))) throw new StudioException(400,"Solicite operações estruturais válidas.");
                foreach (var child in batch) doc = Apply(doc, child, catalog);
                return doc;
            case "rename": doc = doc with { Nome = Title(Text("name")) }; break;
            case "createSection":
                var col = p.GetProperty("column").GetInt32();
                if (col is not (1 or 2)) throw new StudioException(400, "Coluna inválida.");
                doc.Secoes.Add(new(Token(), Title(Text("name")), col, [])); break;
            case "editSection":
                var section = Section(); var index = doc.Secoes.IndexOf(section);
                col = p.GetProperty("column").GetInt32();
                if (col is not (1 or 2)) throw new StudioException(400, "Coluna inválida.");
                doc.Secoes.Remove(section);
                doc.Secoes.Insert(Math.Clamp(p.GetProperty("position").GetInt32(), 0, doc.Secoes.Count), section with { Nome = Title(Text("name")), Coluna = col }); break;
            case "deleteSection": doc.Secoes.Remove(Section()); break;
            case "clearSection": Section().Itens.Clear(); break;
            case "addMeasures":
                var target = Section();
                var requested = p.GetProperty("ids").EnumerateArray().Select(x => x.GetInt32()).Distinct().ToArray();
                if (requested.Length is < 1 or > 500) throw new StudioException(400, "Quantidade inválida de medidas.");
                var map = catalog.ToDictionary(v => v.CodVariavel);
                var existing = doc.Secoes.SelectMany(s => s.Itens).Where(i => i.CodVariavel.HasValue).Select(i => i.CodVariavel!.Value).ToHashSet();
                if (doc.ImportedJson is not null)
                {
                    var tokens = StudioJsonImport.Elements(doc).Select(e => StudioJsonImport.Text(e.Properties, "nome")).ToHashSet(StringComparer.OrdinalIgnoreCase);
                    foreach (var v in catalog.Where(v => tokens.Contains(v.Codigo ?? v.Sigla))) existing.Add(v.CodVariavel);
                }
                var order = ModeloModoTextoRules.ResolveDependencyOrder(requested, catalog.ToDictionary(v => v.CodVariavel, v => doc.ImportedJson is not null && existing.Contains(v.CodVariavel) ? (IReadOnlyList<int>)Array.Empty<int>() : v.Dependencias ?? []));
                foreach (var id in order)
                {
                    if (!map.TryGetValue(id, out var variable) || (!existing.Contains(id) && variable.DependenciasNaoEncontradas?.Count > 0)) throw new StudioException(400, "Medida ou dependência não encontrada.");
                    if (existing.Add(id)) target.Itens.Add(new(Token(), id));
                }
                break;
            case "moveItem":
                var itemId = Text("itemId"); target = Section();
                var source = doc.Secoes.FirstOrDefault(s => s.Itens.Any(i => i.Id == itemId)) ?? throw new StudioException(400, "Campo não encontrado.");
                var item = source.Itens.First(i => i.Id == itemId); source.Itens.Remove(item);
                target.Itens.Insert(Math.Clamp(p.GetProperty("position").GetInt32(), 0, target.Itens.Count), item); break;
            case "applyPositions":
                var positions = p.GetProperty("moves").Deserialize<MeasurePosition[]>(Json);
                if (positions is null || positions.Length is < 1 or > 500 || positions.Any(m => m is null || string.IsNullOrEmpty(m.SourceId) || string.IsNullOrEmpty(m.SectionId)) || positions.Select(m => m.SourceId).Distinct().Count() != positions.Length)
                    throw new StudioException(400, "Posições inválidas.");
                foreach (var move in positions)
                {
                    bool Matches(string id, StudioImportedElement? imported, string key) => id == key || imported?.Properties["id"]?.ToString() == key;
                    var destination = doc.Secoes.SingleOrDefault(s => Matches(s.Id, s.Imported, move.SectionId))
                        ?? throw new StudioException(409, "Seção de destino indisponível.");
                    var sourceItem = doc.Secoes.SelectMany(s => s.Itens).SingleOrDefault(i => Matches(i.Id, i.Imported, move.SourceId))
                        ?? throw new StudioException(409, "Medida indisponível.");
                    var anchor = move.BeforeItemId is null ? null : destination.Itens.SingleOrDefault(i => Matches(i.Id, i.Imported, move.BeforeItemId))?.Id
                        ?? throw new StudioException(409, "A posição de destino mudou.");
                    MoveItems(doc, destination, JsonSerializer.SerializeToElement(new { itemIds = new[] { sourceItem.Id }, beforeItemId = anchor }));
                }
                break;
            case "moveItems":
                MoveItems(doc, Section(), p);
                break;
            case "deleteItem":
                itemId = Text("itemId"); source = doc.Secoes.FirstOrDefault(s => s.Itens.Any(i => i.Id == itemId)) ?? throw new StudioException(400, "Campo não encontrado.");
                source.Itens.RemoveAll(i => i.Id == itemId); break;
            case "setNormality":
                var selectedId = Text("itemId");
                var owner = doc.Secoes.FirstOrDefault(s => s.Itens.Any(i => i.Id == selectedId)) ?? throw new StudioException(400, "Medida não encontrada.");
                var selected = owner.Itens.First(i => i.Id == selectedId);
                if (p.TryGetProperty("codVariavel",out var binding) && binding.ValueKind!=JsonValueKind.Null)
                {
                    var bindCode=binding.GetInt32();
                    if (selected.CodVariavel.HasValue && selected.CodVariavel!=bindCode || !catalog.Any(v=>v.CodVariavel==bindCode))
                        throw new StudioException(400,"Vínculo inválido para a medida.");
                    selected=selected with {CodVariavel=bindCode};
                }
                var setting = p.GetProperty("normality").Deserialize<StudioNormality>(Json);
                if (setting != null) StudioNormalities.Resolve(setting, catalog.FirstOrDefault(v => v.CodVariavel == selected.CodVariavel)?.Referencias);
                owner.Itens[owner.Itens.FindIndex(i=>i.Id==selectedId)] = selected with { Normality = setting, NormalidadeOverride = null };
                break;
            case "chatProperty":
                EditImported(doc,Text("itemId"),Text("property"),Text("value"),catalog);
                break;
            case "editItem":
                itemId = Text("itemId"); source = doc.Secoes.FirstOrDefault(s => s.Itens.Any(i => i.Id == itemId)) ?? throw new StudioException(400, "Campo não encontrado.");
                item = source.Itens.First(i => i.Id == itemId);
                var cod = p.TryGetProperty("codVariavel", out var code) ? code.ValueKind == JsonValueKind.Null ? (int?)null : code.GetInt32() : item.CodVariavel;
                if (cod.HasValue && !catalog.Any(v => v.CodVariavel == cod)) throw new StudioException(400, "Medida não encontrada.");
                source.Itens[source.Itens.IndexOf(item)] = item with { CodVariavel = cod,
                    ExibirGrafico = p.TryGetProperty("chart", out var chart) ? chart.GetBoolean() : item.ExibirGrafico,
                    NormalidadeOverride = p.TryGetProperty("normality", out var normality) ? normality.GetString() : item.NormalidadeOverride }; break;
            case "importSections":
                var incoming = p.GetProperty("sections").Deserialize<List<StudioSection>>(Json) ?? [];
                foreach (var s in incoming) doc.Secoes.Add(new(Token(), Title(s.Nome), s.Coluna, s.Itens.Select(i => i with { Id = Token() }).ToList()));
                break;
            default: throw new StudioException(400, "Comando não permitido.");
        }
        StudioDependencyGuard.Ensure(original, doc, catalog, command.Type);
        if (doc.ImportedJson is not null) doc = StudioJsonImport.Synchronize(original, doc, catalog);
        Shape(doc);
        var structural = Validate(doc, catalog).FirstOrDefault(e => e.Code is "duplicate" or "cycle");
        if (structural is not null) throw new StudioException(400, structural.Message);
        return doc;
    }

    private static void EditImported(StudioDocument doc,string itemId,string property,string value,IReadOnlyList<VariavelOpcao> catalog)
    {
        var item=doc.Secoes.SelectMany(s=>s.Itens).SingleOrDefault(i=>i.Id==itemId);
        if(item?.Imported is null || doc.ImportedJson is null)
            throw new StudioException(400,"Essa propriedade requer um trabalho JSON importado.");
        var data=item.Imported.Properties;
        if(StudioJsonImport.Text(data,"tipo")!="numero") throw new StudioException(400,"Escolha um campo numérico.");
        switch(property)
        {
            case "medida" when System.Text.RegularExpressions.Regex.IsMatch(value,@"\A[\p{L}0-9²³µ%/·. ^-]{1,24}\z") && value.Trim().Length>0:
                data[property]=value.Trim();
                break;
            case "casasDecimais" when int.TryParse(value,out var precision) && precision is >=0 and <= 8:
                data[property]=precision;
                break;
            case "geraGrafico" when bool.TryParse(value,out var chart):
                data[property]=chart;
                var owner=doc.Secoes.Single(s=>s.Itens.Contains(item));
                owner.Itens[owner.Itens.IndexOf(item)]=item with {ExibirGrafico=chart};
                break;
            case "referenciaFormula":
                var parts=value.Split(' ');
                if(parts.Length!=2 || parts.Any(token=>!System.Text.RegularExpressions.Regex.IsMatch(token,@"\AVR_[A-Z0-9_]+\z")))
                    throw new StudioException(400,"Informe os dois códigos VR_ da fórmula.");
                var graph=StudioDependencyGuard.Graph(doc,catalog);
                var origin=graph.Single(n=>n.ItemId==itemId);
                var destination=graph.SingleOrDefault(n=>string.Equals("VR_"+n.Token,parts[1],StringComparison.OrdinalIgnoreCase));
                if(destination is null || destination.Preserved || destination.Key==origin.Key ||
                    !doc.Secoes.SelectMany(s=>s.Itens).Any(i=>i.Id==destination.ItemId))
                    throw new StudioException(400,"A variável de destino deve ser outra medida do modelo.");
                var visited=new HashSet<string>();
                bool Reaches(string key)=>key==origin.Key || visited.Add(key) && graph.Any(n=>n.Key==key && n.Dependencies.Any(Reaches));
                if(Reaches(destination.Key)) throw new StudioException(400,"A substituição criaria uma dependência circular.");
                var key=string.IsNullOrWhiteSpace(StudioJsonImport.Text(data,"funcao"))?"formula":"funcao";
                var expression=StudioJsonImport.Text(data,key);
                if(expression.Contains('"') || expression.Contains('\'') || expression.Contains("//") || expression.Contains("/*"))
                    throw new StudioException(400,"Use o editor de fórmulas para expressões com literais ou comentários.");
                var updated=System.Text.RegularExpressions.Regex.Replace(expression,@"\b"+parts[0]+@"\b",parts[1]);
                if(updated==expression) throw new StudioException(400,"Referência de origem ausente na fórmula.");
                data[key]=updated;
                break;
            default: throw new StudioException(400,"Propriedade ou valor inválido.");
        }
    }

    private static void MoveItems(StudioDocument doc, StudioSection target, JsonElement payload)
    {
        if (!payload.TryGetProperty("itemIds", out var selected) || selected.ValueKind != JsonValueKind.Array ||
            selected.GetArrayLength() is < 1 or > 500 || selected.EnumerateArray().Any(id => id.ValueKind != JsonValueKind.String))
            throw new StudioException(400, "Selecione de 1 a 500 medidas para mover.");
        var ids = selected.EnumerateArray().Select(id => id.GetString()!).ToHashSet();
        if (ids.Count != selected.GetArrayLength()) throw new StudioException(400, "Uma medida foi selecionada mais de uma vez.");

        var items = doc.Secoes.OrderBy(section => section.Coluna).SelectMany(section => section.Itens)
            .Where(item => ids.Contains(item.Id)).ToArray();
        if (items.Length != ids.Count) throw new StudioException(409, "A seleção mudou. Confira as medidas e tente novamente.");

        if (!payload.TryGetProperty("beforeItemId", out var anchor) || anchor.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
            throw new StudioException(400, "Informe a posição de destino.");
        var before = anchor.GetString();
        if (before is not null && (ids.Contains(before) || !target.Itens.Any(item => item.Id == before)))
            throw new StudioException(409, "Escolha uma posição fora das medidas selecionadas na seção de destino.");

        foreach (var section in doc.Secoes) section.Itens.RemoveAll(item => ids.Contains(item.Id));
        var position = before is null ? target.Itens.Count : target.Itens.FindIndex(item => item.Id == before);
        target.Itens.InsertRange(position, items);
    }

    public static void Shape(StudioDocument document)
    {
        Title(document.Nome);
        if (document.ImportedJson is not null && StudioJsonImport.Elements(document).Count() > 500) throw new StudioException(400, "Limite de 500 elementos importados.");
        if (document.Secoes.Count > 100 || document.Secoes.Sum(s => s.Itens.Count) > 500) throw new StudioException(400, "Limite de 100 seções e 500 campos.");
        var ids = document.Secoes.Select(s => s.Id).Concat(document.Secoes.SelectMany(s => s.Itens).Select(i => i.Id)).ToArray();
        if (ids.Any(s => !Guid.TryParse(s, out _)) || ids.Distinct().Count() != ids.Length || document.Secoes.Any(s => s.Coluna is not (1 or 2)))
            throw new StudioException(400, "Identificadores ou colunas inválidos.");
        foreach (var s in document.Secoes) Title(s.Nome);
        if (document.Secoes.SelectMany(s => s.Itens).Any(i => i.NormalidadeOverride?.Length > 8192 || i.Descricao?.Length > 255)
            || System.Text.Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(document, Json)) > (document.ImportedJson is null ? 1 : 2) * 1024 * 1024) throw new StudioException(400, "Conteúdo do rascunho excede os limites permitidos.");
    }

    public static IReadOnlyList<DraftProblem> Validate(StudioDocument document, IReadOnlyList<VariavelOpcao> catalog)
    {
        var errors = new List<DraftProblem>();
        var map = catalog.ToDictionary(v => v.CodVariavel);
        foreach (var item in document.Secoes.SelectMany(s => s.Itens).Where(i => i.Normality != null))
        {
            try { StudioNormalities.Resolve(item.Normality!, map.GetValueOrDefault(item.CodVariavel ?? 0)?.Referencias); }
            catch (StudioException ex) { errors.Add(new("normality", ex.Message, item.Id)); }
        }
        if (document.ImportedJson is not null) return StudioJsonImport.Problems(document)
            .Concat(errors).Concat(document.Secoes.SelectMany(s => s.Itens).Where(i => !i.CodVariavel.HasValue).Select(i => new DraftProblem("import_unlinked", "Campo preservado sem associação ao catálogo.", i.Id))).ToArray();
        var used = new HashSet<int>();
        if (document.Secoes.Count == 0) errors.Add(new("empty", "Inclua uma seção."));
        if (document.Secoes.GroupBy(s => s.Nome.Trim(), StringComparer.OrdinalIgnoreCase).Any(g => g.Count() > 1)) errors.Add(new("section_name", "Existem seções com nomes repetidos."));
        foreach (var item in document.Secoes.SelectMany(s => s.Itens))
        {
            if (item.CodVariavel is not { } id || !map.ContainsKey(id)) { errors.Add(new("unlinked", "Associe o campo a uma medida do catálogo.", item.Id)); continue; }
            if (!used.Add(id)) errors.Add(new("duplicate", "Medida duplicada.", item.Id));
            if (map[id].DependenciasNaoEncontradas?.Count > 0) errors.Add(new("dependency", "Referência de fórmula inexistente.", item.Id));
        }
        try
        {
            var required = ModeloModoTextoRules.ResolveDependencyOrder(used, catalog.ToDictionary(v => v.CodVariavel, v => v.Dependencias ?? []));
            if (required.Except(used).Any()) errors.Add(new("dependency", "Existem dependências ausentes no rascunho."));
        }
        catch (InvalidOperationException) { errors.Add(new("cycle", "Ciclo nas fórmulas das medidas.")); }
        return errors;
    }

    public static SalvarComposicaoRequest Composition(StudioDocument d, bool copy = false) => d.ImportedJson is not null ? throw new StudioException(400, "Modelos importados podem ser salvos como rascunho e exportados em JSON. A publicação perderia componentes.") : new(d.Nome,
        d.Secoes.Select((s, n) => new ComposicaoSecaoRequest(copy ? null : s.CodSecao, s.Nome, s.Coluna,
            d.Secoes.Take(n + 1).Count(x => x.Coluna == s.Coluna), s.Itens.Select((i, index) => new ComposicaoVariavelRequest(i.CodVariavel!.Value, i.ExibirGrafico, index + 1, i.NormalidadeOverride, i.Normality, true)).ToArray())).ToArray());

    // Reverse only entities touched by an operation; edits to other fields survive.
    public static StudioDocument Reverse(StudioDocument current, StudioDocument before, StudioDocument after)
    {
        var now = Flatten(current); var a = Flatten(before); var b = Flatten(after);
        var changed = a.Keys.Union(b.Keys).Where(k => a.GetValueOrDefault(k) != b.GetValueOrDefault(k)).ToArray();
        if (changed.Any(k => now.GetValueOrDefault(k) != b.GetValueOrDefault(k))) throw new StudioException(409, "Outra edição alterou estes itens. Não é possível desfazer sem sobrescrever trabalho posterior.");
        foreach (var k in changed) { if (a.TryGetValue(k, out var value)) now[k] = value; else now.Remove(k); }
        var meta = JsonSerializer.Deserialize<StudioDocument>(now["document"], Json)!;
        var sections = now.Where(p => p.Key.StartsWith("section:")).Select(p => JsonSerializer.Deserialize<SectionEntry>(p.Value, Json)!).OrderBy(p => p.Position).ToArray();
        var items = now.Where(p => p.Key.StartsWith("item:")).Select(p => JsonSerializer.Deserialize<ItemEntry>(p.Value, Json)!).ToArray();
        if (items.Any(i => !sections.Any(s => s.Section.Id == i.SectionId))) throw new StudioException(409, "A reversão deixaria campos sem seção.");
        return meta with { Secoes = sections.Select(s => s.Section with { Itens = items.Where(i => i.SectionId == s.Section.Id).OrderBy(i => i.Position).Select(i => i.Item).ToList() }).ToList() };
    }
    private sealed record SectionEntry(StudioSection Section, int Position);
    private sealed record ItemEntry(StudioItem Item, string SectionId, int Position);
    private static Dictionary<string, string> Flatten(StudioDocument d)
    {
        var map = new Dictionary<string, string> { ["document"] = JsonSerializer.Serialize(d with { Secoes = [] }, Json) };
        for (var n = 0; n < d.Secoes.Count; n++)
        {
            var s = d.Secoes[n]; map["section:" + s.Id] = JsonSerializer.Serialize(new SectionEntry(s with { Itens = [] }, n), Json);
            for (var j = 0; j < s.Itens.Count; j++) map["item:" + s.Itens[j].Id] = JsonSerializer.Serialize(new ItemEntry(s.Itens[j], s.Id, j), Json);
        }
        return map;
    }
}
