using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.StudioDrafts;

namespace ConversorHtml.Tests;

public class StudioNormalityTests
{
    [Fact]
    public void ImportedRangeCanBeReplacedAndRestoredExactly()
    {
        const string input = """{"camposScript":[{"id":1,"nome":"S","tipo":"etiqueta","coluna":1},{"id":2,"nome":"PESO","tipo":"numero","medida":"kg","etiquetaPai":"S","referenciaNormalidade":[{"valorMax":2,"extra":true}],"funcao":"original"}]}""";
        var doc = StudioJsonImport.Parse(Encoding.UTF8.GetBytes(input),"teste.json",[]);
        var itemId = doc.Secoes.Single().Itens.Single().Id;
        DraftCommand Change(StudioNormality? normality) => new(Guid.NewGuid().ToString(),0,"setNormality",JsonSerializer.SerializeToElement(new {itemId,normality}, StudioDocumentEditor.Json));
        var changed = StudioDocumentEditor.Apply(doc,Change(new("personalizada","faixas",null,[new("A",0,2.5m)],null)),[]);
        var output = JsonNode.Parse(StudioJsonImport.Export(changed))!["camposScript"]![1]!;
        Assert.Equal("0",output["referenciaNormalidade"]![0]!["valorMin"]!.ToString());
        Assert.Equal("original",output["funcao"]!.ToString());
        var restored = StudioDocumentEditor.Apply(changed,Change(null),[]);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(input),JsonNode.Parse(StudioJsonImport.Export(restored))));
    }

    [Fact]
    public void MissingReferenceAndOverlappingClassesAreRejected()
    {
        Assert.Throws<StudioException>(()=>StudioNormalities.Resolve(new("referencia","faixas",12,null,null),[]));
        Assert.Throws<StudioException>(()=>StudioNormalities.Resolve(new("personalizada","classes",null,[new("A",0,2,"A"),new("F",1,3,"B")],null),[]));
    }
}
