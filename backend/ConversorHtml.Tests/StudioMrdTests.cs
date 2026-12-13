using System.Text.Json;
using static MdwConteudos.Api.Modules.StudioDrafts.StudioMrdController;

namespace ConversorHtml.Tests;

public class StudioMrdTests
{
    private static MrdContext Context(string text = "[texto fixo]") =>
        new("ux", new(7, -1, 0, 0), [new("VR_PESO", "Peso", "kg", null, true, false)],
            [new(7, [new("table", 0, 0, 80, 40, "", [["Peso", "<<VR_PESO>>", text]])])], []);

    [Fact]
    public void OnlyMaskedTemplateContentIsAccepted()
    {
        Assert.True(ValidRequest(new("Formate a tabela", Context())));
        Assert.False(ValidRequest(new("Formate a tabela", Context("Exemplo sem máscara"))));
    }

    [Fact]
    public void OperationsUsePageNumberAndUpdatedIndexes()
    {
        var result = JsonSerializer.SerializeToElement(new { summary = "Ajuste", operations = new object[] {
            new { action = "set", page = 7, index = 0, row = 0, col = 1, value = "<<VR_PESO>>" },
            new { action = "insert", page = 7, value = "Título" },
            new { action = "style", page = 7, index = 1, bold = true }
        }});
        Assert.True(ValidProposal(result, Context()));
    }

    [Fact]
    public void AlternativesRequireNoOperations()
    {
        Assert.True(ValidProposal(JsonSerializer.SerializeToElement(new { summary = "Qual campo?",
            operations = Array.Empty<object>(), alternatives = new[] { "Peso" } }), Context()));
    }

    [Theory]
    [InlineData("insert", 7, "<<VR_AUSENTE>>")]
    [InlineData("insert", 0, "Peso")]
    [InlineData("script", 7, "Peso")]
    [InlineData("set", 7, "Peso")]
    public void RejectInvalidOperations(string action, int page, string value)
    {
        Assert.False(ValidProposal(JsonSerializer.SerializeToElement(new { summary = "Teste",
            operations = new[] { new { action, page, value, index = 0 } } }), Context()));
    }
}
