using System.Text;
using System.Text.Json.Nodes;
using MdwConteudos.Api.Modules.StudioDrafts;
using Xunit;

namespace ConversorHtml.Tests;

public sealed class FlexConversionTests
{
    private static FlexConversion.Field Field(int id, string token, params string[] functions) =>
        new(id, "TX", token, token, 0, "cm", "0.00",
            new() { ["TVVARIAVEL"] = "T-REAL" }, false, [], functions, null);

    private static FlexConversion.Request Model(params FlexConversion.Field[] fields) =>
        new([new(0, "Medidas")], fields, [], [], null);

    [Fact]
    public void FormulaUsesMappedTokenAndSurvivesStudioImportAndExport()
    {
        var request = Model(Field(1, "VR_PESO"), Field(2, "VR_DOBRO", "valor = (<<vr_peso>> * 2) + 1"))
            with { Names = new() { [1] = "PESOKG" } };
        var result = FlexConversion.Convert(request);
        var document = StudioJsonImport.Parse(Encoding.UTF8.GetBytes(Assert.IsType<string>(result.Json)), "Modelo.json", []);
        var json = JsonNode.Parse(StudioJsonImport.Export(document))!;
        Assert.Equal("( <<VR_PESOKG>> * 2 ) + 1", json["camposScript"]![2]!["funcao"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("VALOR = OBJ_CONTROLE(variavel)")]
    [InlineData("VALOR = VR_A\r\nOBJ_CONTROLE(\"VR_A\") = 2")]
    [InlineData("VALOR = VR_B")]
    [InlineData("VALOR = VR_A /")]
    public void BlocksUnsupportedOrCircularFunctions(string function)
    {
        Assert.Null(FlexConversion.Convert(Model(Field(1, "VR_A"), Field(2, "VR_B", function))).Json);
    }

    [Fact]
    public void RetainsOrdinaryTokensAndUsesVisualOrder()
    {
        var request = Model(Field(1, "VR_MEDIDA_BASE") with { X = 20, Y = 10 },
            Field(2, "VR_MEDIDA_DOBRO", "VALOR = <<VR_MEDIDA_BASE>> * 2") with { X = 10, Y = 10 });
        var json = JsonNode.Parse(Assert.IsType<string>(FlexConversion.Convert(request).Json))!;
        var fields = json["camposScript"]!.AsArray();

        Assert.Equal("MEDIDA_DOBRO", fields[1]!["nome"]!.GetValue<string>());
        Assert.Equal("<<VR_MEDIDA_BASE>> * 2", fields[1]!["funcao"]!.GetValue<string>());
        Assert.Equal("MEDIDA_BASE", fields[2]!["nome"]!.GetValue<string>());
    }

    [Fact]
    public void ResolvesAmbiguousReferenceOnlyAfterExplicitLink()
    {
        var request = Model(Field(1, "VR_A"), Field(2, "vr_a"), Field(3, "VR_B", "VALOR = VR_A * 2"));
        Assert.Null(FlexConversion.Convert(request).Json);
        Assert.NotNull(FlexConversion.Convert(request with { Links = new() { ["VR_A"] = 2 } }).Json);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void BlocksExclusiveUpperBoundAndExtendedDestinationEffects(bool extended)
    {
        var request = Model(Field(1, "VR_A"), Field(2, "VR_B")) with
        {
            Normals = [new(0, "Faixas", "VR_A", "VR_B", [new("0", "10", "Normal", "", "", extended)])]
        };
        var review = FlexConversion.Convert(request);
        Assert.Null(review.Json);
        Assert.Contains(review.Findings, f => f.Status == "pendente" && f.Location.StartsWith("VN"));
    }

    [Fact]
    public void SimpleNormalityProducesAnOrderedExclusiveClassificationOnItsLabel()
    {
        var input = Field(1, "VR_MEDIDA");
        var label = Field(2, "VR_FAIXA") with { Type = "LB" };
        var record = Field(3, "VR_FAIXA") with { Type = "VN" };
        var normal = new FlexConversion.Normal(50, "Faixas", input.Variable, "",
            [new("0", "10,5", "Primeira", "", "", false), new("5", "20", "Segunda", "", "", false)], label.Variable);
        var request = Model(input, label, record) with { Normals = [normal] };
        var result = FlexConversion.Convert(request);
        var doc = StudioJsonImport.Parse(Encoding.UTF8.GetBytes(Assert.IsType<string>(result.Json)), "Modelo.json", []);
        var json = JsonNode.Parse(StudioJsonImport.Export(doc))!;
        var output = json["camposScript"]![2]!;
        Assert.Equal("label", output["tipo"]!.GetValue<string>());
        var code = output["funcao"]!.GetValue<string>();
        Assert.Contains("Math.fround(<<VR_MEDIDA>>)", code);
        Assert.Contains("value >= Math.fround(0) && value < Math.fround(10.5)", code);
        Assert.True(code.IndexOf("Primeira", StringComparison.Ordinal) < code.IndexOf("Segunda", StringComparison.Ordinal));
        Assert.EndsWith("return previous; })()", code);
        Assert.Null(FlexConversion.Convert(request with { Normals = [normal with { Destination = input.Variable }] }).Json);
    }

    [Fact]
    public void PrintKeepsOrderedMarkersAndEscapesSourceHtml()
    {
        var request = Model(Field(1, "VR_A"), Field(2, "VR_B")) with
        {
            Names = new() { [2] = "SEGUNDO" },
            Print = new(true, "Resultado <b> <<VR_B>>\nBase <<VR_A>>", @"{\rtf1 Resultado}")
        };
        var result = FlexConversion.Convert(request);
        var json = JsonNode.Parse(Assert.IsType<string>(result.Json))!;
        Assert.Equal("<p>Resultado &lt;b&gt; &lt;&lt;VR_SEGUNDO&gt;&gt;</p><p>Base &lt;&lt;VR_A&gt;&gt;</p>",
            json["camposScript"]![3]!["valorPadrao"]!.GetValue<string>());
        Assert.NotNull(FlexConversion.Convert(request with { Print = new(false, "<<vr_nomepaciente>>", "<<vr_nomepaciente>>") }).Json);
        Assert.Null(FlexConversion.Convert(request with { Print = new(false, "<<VR_FALTA>>", "<<VR_FALTA>>") }).Json);
        Assert.Null(FlexConversion.Convert(request with { Print = new(true, "", @"{\rtf1{\pict abc}}") }).Json);
    }

    [Fact]
    public void LiteralMessageButtonProducesOnlyAnAlert()
    {
        var button = Field(1, "VR_TESTE", "MsgBox \"Olá\"") with { Type = "BTN" };
        var json = JsonNode.Parse(Assert.IsType<string>(FlexConversion.Convert(Model(button)).Json))!;
        var field = json["camposScript"]![1]!;
        Assert.Equal("botao", field["tipo"]!.GetValue<string>());
        Assert.StartsWith("alert(", field["funcao"]!.GetValue<string>());
        Assert.Null(FlexConversion.Convert(Model(button with { Functions = ["MsgBox VR_A"] })).Json);
    }

    [Fact]
    public void OnlyAnonymousDecorativeLabelsCanBeExcluded()
    {
        var label = Field(2, "") with { Type = "LB" };
        var request = Model(Field(1, "VR_A"), label);
        Assert.Null(FlexConversion.Convert(request).Json);
        Assert.NotNull(FlexConversion.Convert(request with { Exclude = [2] }).Json);
        Assert.Null(FlexConversion.Convert(request with { Exclude = [1, 2] }).Json);
    }

    [Fact]
    public void ImportReviewsArePrivateToTheirOwner()
    {
        var reviews = new StudioJsonReviews();
        var id = reviews.Add(100, new StudioDocument("Modelo", []));
        Assert.NotNull(reviews.Get(id, 100));
        Assert.Throws<StudioException>(() => reviews.Get(id, 101));
        var filters = typeof(FlexConversionController).GetCustomAttributesData();
        Assert.Contains(filters, f => f.AttributeType == typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute));
        Assert.Contains(filters, f => f.AttributeType.Name == "RequirePermissionAttribute" &&
            f.ConstructorArguments.Select(a => a.Value?.ToString()).SequenceEqual(["studio", "converter"]));
    }
}
