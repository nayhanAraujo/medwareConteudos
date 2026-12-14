using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MdwConteudos.Api.Modules.FormulasModelos;
using MdwConteudos.Api.Modules.StudioDrafts;

namespace ConversorHtml.Tests;

public class StudioNormalityTests
{
    [Fact]
    public void ChatChangesOnlyTheImportedPropertyAndRejectsCycles()
    {
        const string input="""{"camposScript":[{"id":1,"nome":"S","tipo":"etiqueta","coluna":1},{"id":2,"nome":"A","tipo":"numero","etiquetaPai":"S","funcao":"VR_B * 2"},{"id":3,"nome":"B","tipo":"numero","etiquetaPai":"S"},{"id":4,"nome":"C","tipo":"numero","etiquetaPai":"S"},{"id":5,"nome":"D","tipo":"numero","etiquetaPai":"S","funcao":"VR_A + 1"}]}""";
        var doc=StudioJsonImport.Parse(Encoding.UTF8.GetBytes(input),"teste.json",[]);
        var itemId=doc.Secoes.Single().Itens.First(i=>i.Imported!.Position==1).Id;
        DraftCommand Change(string property,string value)=>new(Guid.NewGuid().ToString(),0,"chatProperty",JsonSerializer.SerializeToElement(new {itemId,property,value}));
        var changed=StudioDocumentEditor.Apply(doc,Change("referenciaFormula","VR_B VR_C"),[]);
        changed=StudioDocumentEditor.Apply(changed,Change("casasDecimais","2"),[]);
        var output=JsonNode.Parse(StudioJsonImport.Export(changed))!["camposScript"]![1]!;
        Assert.Equal("VR_C * 2",output["funcao"]!.ToString());
        Assert.Equal("2",output["casasDecimais"]!.ToString());
        Assert.Throws<StudioException>(()=>StudioDocumentEditor.Apply(doc,Change("referenciaFormula","VR_B VR_D"),[]));
        Assert.Throws<StudioException>(()=>StudioDocumentEditor.Apply(doc,Change("funcao","alert()"),[]));
    }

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
    public void MixedNormalityKeepsReferenceAndClassificationRowsInSeparateArrays()
    {
        var choice = StudioNormalities.Resolve(new("personalizada", "mista", null,
            [new("F", 25.7m, 32.9m), new("F", 33m, 36m, "Leve")], "Observação"), []);
        var field = new JsonObject { ["medida"] = "mm" };

        StudioNormalities.WriteJson(field, choice);

        Assert.Equal("25.7", field["referenciaNormalidade"]![0]!["valorMin"]!.ToString());
        Assert.Equal("Leve", field["normalidades"]![0]!["descricao"]!.ToString());
        Assert.Equal("Observação", field["comentario"]!.ToString());
    }

    [Fact]
    public void MissingReferenceAndOverlappingClassesAreRejected()
    {
        Assert.Throws<StudioException>(()=>StudioNormalities.Resolve(new("referencia","faixas",12,null,null),[]));
        Assert.Throws<StudioException>(()=>StudioNormalities.Resolve(new("personalizada","classes",null,[new("A",0,2,"A"),new("F",1,3,"B")],null),[]));
    }
}
