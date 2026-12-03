using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Modules.ApiPublica.Swagger;
using Swashbuckle.AspNetCore.Annotations;

namespace MdwConteudos.Api.Modules.ApiPublica;

public partial class ApiPublicaController
{
    [HttpGet("apiconteudos/v1/grupos-frases")]
    [HttpGet("api/v1/grupos-frases")]
    [Produces("application/json")]
    [SwaggerOperation(Summary = "Listar grupos do Banco de Frases", Tags = new[] { "Banco de Frases" }, Description = "Consulta o banco Referencias. Inclui codgrupopai para reconstruir a hierarquia. Ordena por nome e codigo. Sem status inclui ativos e inativos; filtros de filhos sao diretos, nao recursivos. total conta todos os resultados filtrados.")]
    [SwaggerResponse(200, "Grupos paginados", typeof(BancoFrasesPageDoc<GrupoFraseItemDoc>))]
    [SwaggerResponse(400, "Filtro ou paginacao invalida", typeof(ApiErrorDoc))]
    [SwaggerResponse(401, "JWT parceiro ausente ou invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(500, "Erro interno", typeof(ApiErrorDoc))]
    public Task<IActionResult> GruposFrases(
        [FromQuery, SwaggerParameter(Description = "Trecho literal do nome, sem diferenca de caixa; ate 200 caracteres")] string? search = null,
        [FromQuery, SwaggerParameter(Description = "1 ativo, 0 inativo; omitido inclui todos")] int? status = null,
        [FromQuery, SwaggerParameter(Description = "0 para raizes (pai NULL ou 0), positivo para filhos diretos; omitido inclui todos")] int? codgrupopai = null,
        [FromQuery, SwaggerParameter(Description = "Pagina >= 1")] int page = 1,
        [FromQuery, SwaggerParameter(Description = "Itens por pagina, de 1 a 200")] int pageSize = 30,
        CancellationToken ct = default) => _api.GetGruposFrasesAsync(search, status, codgrupopai, page, pageSize, ct);

    [HttpGet("apiconteudos/v1/grupos-frases/{codgrupo:int}")]
    [HttpGet("api/v1/grupos-frases/{codgrupo:int}")]
    [Produces("application/json")]
    [SwaggerOperation(Summary = "Detalhar grupo do Banco de Frases", Tags = new[] { "Banco de Frases" }, Description = "Consulta o banco Referencias e retorna o grupo e seu pai, inclusive se inativo. Para frases use GET /frases?codgrupo=CODIGO.")]
    [SwaggerResponse(200, "Grupo", typeof(BancoFrasesDetailDoc<GrupoFraseItemDoc>))]
    [SwaggerResponse(400, "Codigo invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(401, "JWT parceiro ausente ou invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(404, "Grupo nao encontrado", typeof(ApiErrorDoc))]
    [SwaggerResponse(500, "Erro interno", typeof(ApiErrorDoc))]
    public Task<IActionResult> GrupoFrase(int codgrupo, CancellationToken ct) => _api.GetGrupoFraseAsync(codgrupo, ct);

    [HttpGet("apiconteudos/v1/frases")]
    [HttpGet("api/v1/frases")]
    [Produces("application/json")]
    [SwaggerOperation(Summary = "Listar frases", Tags = new[] { "Banco de Frases" }, Description = "Consulta FRASE do banco Referencias, nao o Assistente. Retorna conteudo original completo, sem converter HTML/RTF ou remover espacos. formato: HTML, RTF, TEXTO; ambos null se nao ha conteudo. Ordena por titulo e codigo. Sem status inclui todos. codgrupo filtra somente o grupo informado. Sem resultados retorna data vazia e total=0.")]
    [SwaggerResponse(200, "Frases paginadas", typeof(BancoFrasesPageDoc<FraseItemDoc>))]
    [SwaggerResponse(400, "Filtro ou paginacao invalida", typeof(ApiErrorDoc))]
    [SwaggerResponse(401, "JWT parceiro ausente ou invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(500, "Erro interno", typeof(ApiErrorDoc))]
    public Task<IActionResult> Frases(
        [FromQuery, SwaggerParameter(Description = "Trecho literal do titulo ou codigo, sem diferenca de caixa; ate 200 caracteres")] string? search = null,
        [FromQuery, SwaggerParameter(Description = "1 ativo, 0 inativo; omitido inclui todos")] int? status = null,
        [FromQuery, SwaggerParameter(Description = "Codigo positivo do grupo; nao inclui descendentes")] int? codgrupo = null,
        [FromQuery, SwaggerParameter(Description = "Pagina >= 1")] int page = 1,
        [FromQuery, SwaggerParameter(Description = "Itens por pagina, de 1 a 200")] int pageSize = 30,
        CancellationToken ct = default) => _api.GetFrasesAsync(search, status, codgrupo, page, pageSize, ct);

    [HttpGet("apiconteudos/v1/frases/{codfrase:int}")]
    [HttpGet("api/v1/frases/{codfrase:int}")]
    [Produces("application/json")]
    [SwaggerOperation(Summary = "Detalhar frase", Tags = new[] { "Banco de Frases" }, Description = "Retorna o conteudo original completo e seu formato (HTML, RTF ou TEXTO), inclusive de frases inativas. Nao converte ou sanitiza o conteudo armazenado. Conteudo ausente retorna conteudo e formato null.")]
    [SwaggerResponse(200, "Frase", typeof(BancoFrasesDetailDoc<FraseItemDoc>))]
    [SwaggerResponse(400, "Codigo invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(401, "JWT parceiro ausente ou invalido", typeof(ApiErrorDoc))]
    [SwaggerResponse(404, "Frase nao encontrada", typeof(ApiErrorDoc))]
    [SwaggerResponse(500, "Erro interno", typeof(ApiErrorDoc))]
    public Task<IActionResult> Frase(int codfrase, CancellationToken ct) => _api.GetFraseAsync(codfrase, ct);
}
