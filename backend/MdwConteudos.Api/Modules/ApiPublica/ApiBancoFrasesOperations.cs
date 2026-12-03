using Dapper;
using Microsoft.AspNetCore.Mvc;
using MdwConteudos.Api.Modules.ConteudosImpressos;

namespace MdwConteudos.Api.Modules.ApiPublica;

public partial class ApiPublicaService
{
    private const string GrupoFraseColumns = "CODGRUPO, CODGRUPOPAI, GRUPO, STATUS FROM GRUPOFRASE";
    private const string FraseColumns = "CODFRASE, CODGRUPO, CODIGO, TITULO, FRASE, STATUS FROM FRASE";

    public async Task<IActionResult> GetGruposFrasesAsync(string? search, int? status, int? codgrupopai, int page, int pageSize, CancellationToken ct)
    {
        var invalid = ValidateBancoFrasesQuery(search, status, page, pageSize);
        if (invalid is not null) return invalid;
        if (codgrupopai < 0) return BancoFrasesBadRequest("Use codgrupopai=0 para raizes ou um codigo positivo para filhos diretos.");
        try
        {
            var where = new List<string> { "1=1" };
            if (!string.IsNullOrWhiteSpace(search)) where.Add("GRUPO CONTAINING @search");
            if (status.HasValue) where.Add("STATUS = @status");
            if (codgrupopai == 0) where.Add("(CODGRUPOPAI IS NULL OR CODGRUPOPAI = 0)");
            else if (codgrupopai.HasValue) where.Add("CODGRUPOPAI = @codgrupopai");
            var filter = " WHERE " + string.Join(" AND ", where);
            var args = new { search = search?.Trim(), status, codgrupopai, take = pageSize, skip = ((long)page - 1) * pageSize };
            await using var conn = await _db.OpenConnectionAsync(ct);
            var total = await conn.ExecuteScalarAsync<int>(new CommandDefinition("SELECT COUNT(*) FROM GRUPOFRASE" + filter, args, cancellationToken: ct));
            var rows = await conn.QueryAsync(new CommandDefinition(
                "SELECT FIRST @take SKIP @skip " + GrupoFraseColumns + filter + " ORDER BY GRUPO, CODGRUPO", args, cancellationToken: ct));
            return BancoFrasesPage(rows.Select(r => MapGrupoFrase(r)).ToList(), total, page, pageSize);
        }
        catch (Exception ex) { return Err500(ex); }
    }

    public async Task<IActionResult> GetGrupoFraseAsync(int codgrupo, CancellationToken ct)
    {
        if (codgrupo <= 0) return BancoFrasesBadRequest("Informe codgrupo positivo.");
        try
        {
            await using var conn = await _db.OpenConnectionAsync(ct);
            var row = await conn.QuerySingleOrDefaultAsync(new CommandDefinition("SELECT " + GrupoFraseColumns + " WHERE CODGRUPO = @codgrupo", new { codgrupo }, cancellationToken: ct));
            return row is null ? BancoFrasesNotFound("Grupo nao encontrado") : new OkObjectResult(ApiV1Contract.Ok(MapGrupoFrase(row)));
        }
        catch (Exception ex) { return Err500(ex); }
    }

    public async Task<IActionResult> GetFrasesAsync(string? search, int? status, int? codgrupo, int page, int pageSize, CancellationToken ct)
    {
        var invalid = ValidateBancoFrasesQuery(search, status, page, pageSize);
        if (invalid is not null) return invalid;
        if (codgrupo <= 0) return BancoFrasesBadRequest("Informe codgrupo positivo.");
        try
        {
            var where = new List<string> { "1=1" };
            if (!string.IsNullOrWhiteSpace(search)) where.Add("(TITULO CONTAINING @search OR CODIGO CONTAINING @search)");
            if (status.HasValue) where.Add("STATUS = @status");
            if (codgrupo.HasValue) where.Add("CODGRUPO = @codgrupo");
            var filter = " WHERE " + string.Join(" AND ", where);
            var args = new { search = search?.Trim(), status, codgrupo, take = pageSize, skip = ((long)page - 1) * pageSize };
            await using var conn = await _db.OpenConnectionAsync(ct);
            var total = await conn.ExecuteScalarAsync<int>(new CommandDefinition("SELECT COUNT(*) FROM FRASE" + filter, args, cancellationToken: ct));
            var rows = await conn.QueryAsync(new CommandDefinition(
                "SELECT FIRST @take SKIP @skip " + FraseColumns + filter + " ORDER BY TITULO, CODFRASE", args, cancellationToken: ct));
            return BancoFrasesPage(rows.Select(r => MapFrasePublica(r)).ToList(), total, page, pageSize);
        }
        catch (Exception ex) { return Err500(ex); }
    }

    public async Task<IActionResult> GetFraseAsync(int codfrase, CancellationToken ct)
    {
        if (codfrase <= 0) return BancoFrasesBadRequest("Informe codfrase positivo.");
        try
        {
            await using var conn = await _db.OpenConnectionAsync(ct);
            var row = await conn.QuerySingleOrDefaultAsync(new CommandDefinition("SELECT " + FraseColumns + " WHERE CODFRASE = @codfrase", new { codfrase }, cancellationToken: ct));
            return row is null ? BancoFrasesNotFound("Frase nao encontrada") : new OkObjectResult(ApiV1Contract.Ok(MapFrasePublica(row)));
        }
        catch (Exception ex) { return Err500(ex); }
    }

    private static object MapGrupoFrase(dynamic row) => new
    {
        codgrupo = (int)row.CODGRUPO,
        codgrupopai = (int?)row.CODGRUPOPAI,
        nome = (string?)row.GRUPO,
        status = (int?)row.STATUS
    };

    private static object MapFrasePublica(dynamic row)
    {
        object? blob = row.FRASE;
        var content = blob is null or DBNull ? null : ConteudoTextCodec.Decode(blob);
        return new
        {
            codfrase = (int)row.CODFRASE,
            codgrupo = (int?)row.CODGRUPO,
            codigo = (string?)row.CODIGO,
            titulo = (string?)row.TITULO,
            conteudo = content,
            formato = content is null ? null : ConteudoTextCodec.IsRtf(content) ? "RTF" : ConteudoTextCodec.IsHtml(content) ? "HTML" : "TEXTO",
            status = (int?)row.STATUS
        };
    }

    private static IActionResult BancoFrasesPage(List<object> data, int total, int page, int pageSize)
    {
        var body = ApiV1Contract.Ok(data, total);
        body["page"] = page;
        body["pageSize"] = pageSize;
        body["totalPages"] = total == 0 ? 0 : (int)Math.Ceiling(total / (double)pageSize);
        return new OkObjectResult(body);
    }

    private static IActionResult? ValidateBancoFrasesQuery(string? search, int? status, int page, int pageSize)
    {
        if (page < 1 || pageSize is < 1 or > 200) return BancoFrasesBadRequest("Use page >= 1 e pageSize entre 1 e 200.");
        if (status.HasValue && status is not (0 or 1)) return BancoFrasesBadRequest("Use status=1 (ativo), status=0 (inativo), ou omita para todos.");
        if (search?.Trim().Length > 200) return BancoFrasesBadRequest("search deve ter ate 200 caracteres.");
        return null;
    }

    private static IActionResult BancoFrasesBadRequest(string message) => new BadRequestObjectResult(new { success = false, error = "Parametro invalido", message });
    private static IActionResult BancoFrasesNotFound(string error) => new NotFoundObjectResult(new { success = false, error });
}
