using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Exportacao;

namespace MdwConteudos.Api.Modules.ExportarBanco;

public sealed record FonteExportacao(long Id, int Cliente, string Nome, DateTime? UltimoContato, short Ativo, short Ativado);
public sealed record EstadoPedido(long Id, string Estado, short TabelasConcluidas, string? Erro,
    string? CatalogoJson, string? Arquivo, DateTime Expira);
public sealed record OpcaoAcesso(int Id, string Nome);
public sealed record VinculoExportacao(int Cliente, int Usuario, string Nome);

public sealed class ExportacaoStore(IFirebirdConnectionFactory db, TimeProvider clock)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private DateTime Now => clock.GetUtcNow().UtcDateTime;
    private static string Secret() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    private static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(value)));
    internal static bool IsHex(string? value, int length) => value?.Length == length && value.All(Uri.IsHexDigit);

    public async Task<IEnumerable<FonteExportacao>> FontesAsync(int usuario, bool admin, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        return await c.QueryAsync<FonteExportacao>(new CommandDefinition("""
            SELECT f.CODCONECTOREXPORTACAO AS Id, f.CODCLIENTE AS Cliente, f.NOME,
                f.DTHRULTCONTATO AS UltimoContato, f.ATIVO, CAST(IIF(f.CHAVECONECTOR IS NULL,0,1) AS SMALLINT) AS Ativado
            FROM CONECTOREXPORTACAO f JOIN CLIENTES cl ON cl.CODCLIENTE=f.CODCLIENTE
            WHERE (@admin=1 OR (f.ATIVO=1 AND cl.STATUS=1 AND f.CHAVECONECTOR IS NOT NULL AND EXISTS (
                SELECT 1 FROM CLIENTE_USUARIOEXPORTACAO v WHERE v.CODCLIENTE=f.CODCLIENTE AND v.CODUSUARIO=@usuario)))
            ORDER BY f.NOME
            """, new { usuario, admin = admin ? 1 : 0 }, cancellationToken: ct));
    }

    public async Task<(long Id, string Codigo)?> CriarFonteAsync(int cliente, string nome, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        if (await c.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM CLIENTES WHERE CODCLIENTE=@cliente AND STATUS=1", new { cliente }, cancellationToken: ct)) != 1)
            return null;
        var codigo = Secret();
        var now = Now;
        var fonte = await c.ExecuteScalarAsync<long>(new CommandDefinition("""
            INSERT INTO CONECTOREXPORTACAO(CODCLIENTE,NOME,CHAVEATIVACAO,DTHRATIVACAOEXPIRA,DTHRCRIACAO)
            VALUES(@cliente,@nome,@hash,@expira,@now) RETURNING CODCONECTOREXPORTACAO
            """, new { cliente, nome, hash = Hash(codigo), expira = now.AddMinutes(15), now }, cancellationToken: ct));
        return (fonte, codigo);
    }

    public async Task<string?> RenovarAtivacaoAsync(long fonte, CancellationToken ct)
    {
        var codigo = Secret();
        await using var c = await db.OpenConnectionAsync(ct);
        var count = await c.ExecuteAsync(new CommandDefinition("""
            UPDATE CONECTOREXPORTACAO SET CHAVEATIVACAO=@hash,DTHRATIVACAOEXPIRA=@expira
            WHERE CODCONECTOREXPORTACAO=@fonte AND ATIVO=1 AND CHAVECONECTOR IS NULL
            """, new { fonte, hash = Hash(codigo), expira = Now.AddMinutes(15) }, cancellationToken: ct));
        return count == 1 ? codigo : null;
    }

    public async Task RevogarAsync(long fonte, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        await using var tx = await c.BeginTransactionAsync(ct);
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE CONECTOREXPORTACAO SET ATIVO=0,CHAVECONECTOR=NULL,CHAVEATIVACAO=NULL,DTHRATIVACAOEXPIRA=NULL
            WHERE CODCONECTOREXPORTACAO=@fonte
            """, new { fonte }, tx, cancellationToken: ct));
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO SET ESTADO='cancelado',DTHRULTMODIFICACAO=@now,CHAVERESERVA=NULL,DTHRRESERVA=NULL
            WHERE CODCONECTOREXPORTACAO=@fonte AND ESTADO IN ('fila','executando')
            """, new { fonte, now = Now }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
    }

    public async Task<object> AcessosAsync(int cliente, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        var clientes = await c.QueryAsync<OpcaoAcesso>(new CommandDefinition(
            "SELECT CODCLIENTE AS Id,NOME FROM CLIENTES WHERE STATUS=1 ORDER BY NOME", cancellationToken: ct));
        var usuarios = await c.QueryAsync<OpcaoAcesso>(new CommandDefinition(
            "SELECT CODUSUARIO AS Id,NOME FROM USUARIO WHERE STATUS=-1 ORDER BY NOME", cancellationToken: ct));
        var vinculos = await c.QueryAsync<VinculoExportacao>(new CommandDefinition("""
            SELECT v.CODCLIENTE AS Cliente,v.CODUSUARIO AS Usuario,u.NOME
            FROM CLIENTE_USUARIOEXPORTACAO v JOIN USUARIO u ON u.CODUSUARIO=v.CODUSUARIO
            WHERE v.CODCLIENTE=@cliente ORDER BY u.NOME
            """, new { cliente }, cancellationToken: ct));
        return new { clientes, usuarios, vinculos };
    }

    public async Task<bool> VinculoAsync(int cliente, int usuario, bool ativo, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        if (!ativo)
        {
            await c.ExecuteAsync(new CommandDefinition("""
                DELETE FROM CLIENTE_USUARIOEXPORTACAO WHERE CODCLIENTE=@cliente AND CODUSUARIO=@usuario
                """, new { cliente, usuario }, cancellationToken: ct));
            return true;
        }
        return await c.ExecuteAsync(new CommandDefinition("""
            MERGE INTO CLIENTE_USUARIOEXPORTACAO v
            USING (SELECT cl.CODCLIENTE, u.CODUSUARIO FROM CLIENTES cl CROSS JOIN USUARIO u
                   WHERE cl.CODCLIENTE=@cliente AND cl.STATUS=1 AND u.CODUSUARIO=@usuario AND u.STATUS=-1) a
            ON (a.CODCLIENTE=v.CODCLIENTE AND a.CODUSUARIO=v.CODUSUARIO)
            WHEN MATCHED THEN UPDATE SET v.CODUSUARIO=a.CODUSUARIO
            WHEN NOT MATCHED THEN INSERT (CODCLIENTE,CODUSUARIO) VALUES(a.CODCLIENTE,a.CODUSUARIO)
            """, new { cliente, usuario }, cancellationToken: ct)) == 1;
    }

    public async Task<CredencialConector?> AtivarAsync(string codigo, CancellationToken ct)
    {
        if (!IsHex(codigo, 64)) return null;
        var now = Now;
        var token = Secret();
        await using var c = await db.OpenConnectionAsync(ct);
        await using var tx = await c.BeginTransactionAsync(ct);
        var fonte = await c.ExecuteScalarAsync<long?>(new CommandDefinition("""
            SELECT CODCONECTOREXPORTACAO FROM CONECTOREXPORTACAO
            WHERE CHAVEATIVACAO=@hash AND DTHRATIVACAOEXPIRA>@now AND ATIVO=1
            """, new { hash = Hash(codigo.ToUpperInvariant()), now }, tx, cancellationToken: ct));
        if (fonte is null) return null;
        var changed = await c.ExecuteAsync(new CommandDefinition("""
            UPDATE CONECTOREXPORTACAO SET CHAVECONECTOR=@token,CHAVEATIVACAO=NULL,DTHRATIVACAOEXPIRA=NULL
            WHERE CODCONECTOREXPORTACAO=@fonte AND CHAVEATIVACAO=@hash AND DTHRATIVACAOEXPIRA>@now AND ATIVO=1
            """, new { token = Hash(token), fonte, hash = Hash(codigo.ToUpperInvariant()), now }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
        return changed == 1 ? new CredencialConector(fonte.Value, token) : null;
    }

    public async Task<long?> AutorizarConectorAsync(string token, CancellationToken ct)
    {
        if (!IsHex(token, 64)) return null;
        await using var c = await db.OpenConnectionAsync(ct);
        return await c.ExecuteScalarAsync<long?>(new CommandDefinition("""
            SELECT f.CODCONECTOREXPORTACAO FROM CONECTOREXPORTACAO f JOIN CLIENTES cl ON cl.CODCLIENTE=f.CODCLIENTE
            WHERE f.CHAVECONECTOR=@hash AND f.ATIVO=1 AND cl.STATUS=1
            """, new { hash = Hash(token) }, cancellationToken: ct));
    }

    public async Task<long?> CriarPedidoAsync(long fonte, int usuario, PedidoExportacao pedido, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        await using var tx = await c.BeginTransactionAsync(ct);
        // Lock the source so concurrent submissions cannot bypass the pending-job limit.
        var found = await c.ExecuteScalarAsync<long?>(new CommandDefinition("""
            SELECT f.CODCONECTOREXPORTACAO FROM CONECTOREXPORTACAO f
            WHERE f.CODCONECTOREXPORTACAO=@fonte AND f.ATIVO=1 AND f.CHAVECONECTOR IS NOT NULL
              AND EXISTS(SELECT 1 FROM CLIENTES cl WHERE cl.CODCLIENTE=f.CODCLIENTE AND cl.STATUS=1)
              AND EXISTS(SELECT 1 FROM CLIENTE_USUARIOEXPORTACAO v WHERE v.CODCLIENTE=f.CODCLIENTE AND v.CODUSUARIO=@usuario)
            WITH LOCK
            """, new { fonte, usuario }, tx, cancellationToken: ct));
        if (found is null) return null;
        var now = Now;
        if (await c.ExecuteScalarAsync<int>(new CommandDefinition("""
            SELECT COUNT(*) FROM PEDIDOEXPORTACAO WHERE CODCONECTOREXPORTACAO=@fonte
              AND ESTADO IN ('fila','executando') AND DTHREXPIRACAO>@now
            """, new { fonte, now }, tx, cancellationToken: ct)) >= 10)
            throw new ExportarBancoValidationException("A fila deste conector está cheia. Aguarde e tente novamente.");
        var id = await c.ExecuteScalarAsync<long>(new CommandDefinition("""
            INSERT INTO PEDIDOEXPORTACAO(CODCONECTOREXPORTACAO,CODUSUARIO,ESTADO,TIPO,PARAMETROS,
              DTHREXPIRACAO,DTHRCRIACAO,DTHRULTMODIFICACAO)
            VALUES(@fonte,@usuario,'fila',@tipo,@parametros,@expira,@now,@now) RETURNING CODPEDIDOEXPORTACAO
            """, new { fonte, usuario, tipo = pedido.Tipo, parametros = JsonSerializer.Serialize(pedido, Json),
                expira = now.AddHours(1), now }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
        return id;
    }

    public async Task<EstadoPedido?> ConsultarAsync(long id, int usuario, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        return await c.QuerySingleOrDefaultAsync<EstadoPedido>(new CommandDefinition("""
            SELECT p.CODPEDIDOEXPORTACAO AS Id,
                CASE WHEN p.DTHREXPIRACAO<=@now THEN 'expirado' ELSE p.ESTADO END AS Estado,
                p.TABELASCONCLUIDAS,p.ERRO,p.CATALOGO AS CatalogoJson,p.ARQUIVO,p.DTHREXPIRACAO AS Expira
            FROM PEDIDOEXPORTACAO p JOIN CONECTOREXPORTACAO f ON f.CODCONECTOREXPORTACAO=p.CODCONECTOREXPORTACAO
            JOIN CLIENTES cl ON cl.CODCLIENTE=f.CODCLIENTE
            WHERE p.CODPEDIDOEXPORTACAO=@id AND p.CODUSUARIO=@usuario AND cl.STATUS=1 AND f.ATIVO=1
              AND EXISTS (SELECT 1 FROM CLIENTE_USUARIOEXPORTACAO v WHERE v.CODCLIENTE=f.CODCLIENTE AND v.CODUSUARIO=@usuario)
            """, new { id, usuario, now = Now }, cancellationToken: ct));
    }

    public async Task<bool> CancelarAsync(long id, int usuario, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        return await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO p SET ESTADO='cancelado',DTHRULTMODIFICACAO=@now,CHAVERESERVA=NULL,DTHRRESERVA=NULL
            WHERE p.CODPEDIDOEXPORTACAO=@id AND p.CODUSUARIO=@usuario AND p.ESTADO IN ('fila','executando')
              AND EXISTS (SELECT 1 FROM CONECTOREXPORTACAO f JOIN CLIENTE_USUARIOEXPORTACAO v ON v.CODCLIENTE=f.CODCLIENTE
                          WHERE f.CODCONECTOREXPORTACAO=p.CODCONECTOREXPORTACAO AND v.CODUSUARIO=@usuario)
            """, new { id, usuario, now = Now }, cancellationToken: ct)) == 1;
    }

    private sealed record Candidato(long Id, string Parametros);

    public async Task<TrabalhoExportacao?> ReservarAsync(long fonte, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        await using var tx = await c.BeginTransactionAsync(ct);
        var now = Now;
        if (await c.ExecuteAsync(new CommandDefinition("""
            UPDATE CONECTOREXPORTACAO SET DTHRULTCONTATO=@now WHERE CODCONECTOREXPORTACAO=@fonte AND ATIVO=1
            """, new { fonte, now }, tx, cancellationToken: ct)) != 1)
            return null;
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO SET ESTADO='falha',ERRO='conector_interrompido',CHAVERESERVA=NULL,
                DTHRRESERVA=NULL,DTHRULTMODIFICACAO=@now
            WHERE CODCONECTOREXPORTACAO=@fonte AND ESTADO='executando' AND DTHRRESERVA<=@now AND TENTATIVAS>=2
            """, new { fonte, now }, tx, cancellationToken: ct));
        var candidato = await c.QuerySingleOrDefaultAsync<Candidato>(new CommandDefinition("""
            SELECT FIRST 1 p.CODPEDIDOEXPORTACAO AS Id,p.PARAMETROS FROM PEDIDOEXPORTACAO p
            JOIN CONECTOREXPORTACAO f ON f.CODCONECTOREXPORTACAO=p.CODCONECTOREXPORTACAO
            WHERE p.CODCONECTOREXPORTACAO=@fonte AND p.DTHREXPIRACAO>@now
              AND (p.ESTADO='fila' OR (p.ESTADO='executando' AND p.DTHRRESERVA<=@now AND p.TENTATIVAS<2))
              AND EXISTS (SELECT 1 FROM CLIENTE_USUARIOEXPORTACAO v WHERE v.CODCLIENTE=f.CODCLIENTE AND v.CODUSUARIO=p.CODUSUARIO)
              AND NOT EXISTS (SELECT 1 FROM PEDIDOEXPORTACAO e WHERE e.CODCONECTOREXPORTACAO=@fonte
                              AND e.ESTADO='executando' AND e.DTHRRESERVA>@now AND e.DTHREXPIRACAO>@now)
            ORDER BY p.CODPEDIDOEXPORTACAO
            """, new { fonte, now }, tx, cancellationToken: ct));
        if (candidato is null)
        {
            await tx.CommitAsync(ct);
            return null;
        }
        var reserva = Guid.NewGuid().ToString("N");
        var id = candidato.Id;
        var changed = await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO SET ESTADO='executando',CHAVERESERVA=@reserva,DTHRRESERVA=@expira,
                TENTATIVAS=TENTATIVAS+1,DTHRULTMODIFICACAO=@now,TABELASCONCLUIDAS=0
            WHERE CODPEDIDOEXPORTACAO=@id AND (ESTADO='fila' OR (ESTADO='executando' AND DTHRRESERVA<=@now))
            """, new { id, reserva, expira = now.AddMinutes(2), now }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
        return changed == 1 ? new TrabalhoExportacao(id, reserva, JsonSerializer.Deserialize<PedidoExportacao>(candidato.Parametros, Json)!) : null;
    }

    private const string ReservaValida = """
        WHERE p.CODPEDIDOEXPORTACAO=@id AND p.CODCONECTOREXPORTACAO=@fonte AND p.ESTADO='executando'
          AND p.CHAVERESERVA=@reserva AND p.DTHRRESERVA>@now AND p.DTHREXPIRACAO>@now
          AND EXISTS (SELECT 1 FROM CONECTOREXPORTACAO f JOIN CLIENTES cl ON cl.CODCLIENTE=f.CODCLIENTE
                      JOIN CLIENTE_USUARIOEXPORTACAO v ON v.CODCLIENTE=f.CODCLIENTE
                      WHERE f.CODCONECTOREXPORTACAO=@fonte AND f.ATIVO=1 AND cl.STATUS=1 AND v.CODUSUARIO=p.CODUSUARIO)
        """;

    public async Task<bool> ProgressoAsync(long id, long fonte, ProgressoExportacao progresso, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        await using var tx = await c.BeginTransactionAsync(ct);
        var now = Now;
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE CONECTOREXPORTACAO SET DTHRULTCONTATO=@now WHERE CODCONECTOREXPORTACAO=@fonte AND ATIVO=1
            """, new { fonte, now }, tx, cancellationToken: ct));
        var changed = await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO p SET DTHRRESERVA=@limite,DTHRULTMODIFICACAO=@now,
              TABELASCONCLUIDAS=MAXVALUE(TABELASCONCLUIDAS,@tabelasConcluidas)
            """ + "\n" + ReservaValida,
            new { id, fonte, progresso.Reserva, progresso.TabelasConcluidas, now, limite = now.AddMinutes(2) }, tx, cancellationToken: ct));
        await tx.CommitAsync(ct);
        return changed == 1;
    }

    public async Task<string?> PedidoReservadoAsync(long id, long fonte, string reserva, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        return await c.ExecuteScalarAsync<string>(new CommandDefinition(
            "SELECT p.PARAMETROS FROM PEDIDOEXPORTACAO p " + ReservaValida + " AND p.TIPO='exportacao'",
            new { id, fonte, reserva, now = Now }, cancellationToken: ct));
    }

    public async Task<bool> FinalizarAsync(long id, long fonte, string reserva, string? arquivo,
        ExportarBancoCatalogoResult? catalogo, string? erro, CancellationToken ct)
    {
        await using var c = await db.OpenConnectionAsync(ct);
        var now = Now;
        var tipo = arquivo is not null ? "exportacao" : catalogo is not null ? "catalogo" : null;
        var estado = erro is null ? "concluido" : "falha";
        var count = await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO p SET ESTADO=@estado,ARQUIVO=@arquivo,CATALOGO=@catalogo,ERRO=@erro,
                DTHREXPIRACAO=@expira,DTHRULTMODIFICACAO=@now,CHAVERESERVA=NULL,DTHRRESERVA=NULL
            """ + "\n" + ReservaValida + " AND (CAST(@tipo AS VARCHAR(10)) IS NULL OR p.TIPO=@tipo)",
            new { id, fonte, reserva, estado, arquivo, catalogo = catalogo is null ? null : JsonSerializer.Serialize(catalogo, Json),
                erro, expira = now.AddHours(1), now, tipo }, cancellationToken: ct));
        return count == 1;
    }

    public async Task LimparAsync(CancellationToken ct)
    {
        var now = Now;
        await using var c = await db.OpenConnectionAsync(ct);
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO SET ESTADO='expirado',CATALOGO=NULL,ARQUIVO=NULL,CHAVERESERVA=NULL,DTHRRESERVA=NULL
            WHERE DTHREXPIRACAO<=@now AND ESTADO<>'expirado'
            """, new { now }, cancellationToken: ct));
        await c.ExecuteAsync(new CommandDefinition("""
            UPDATE PEDIDOEXPORTACAO SET ESTADO='falha',ERRO='conector_interrompido',CHAVERESERVA=NULL,DTHRRESERVA=NULL,
                DTHRULTMODIFICACAO=@now
            WHERE ESTADO='executando' AND DTHRRESERVA<=@now AND TENTATIVAS>=2
            """, new { now }, cancellationToken: ct));
        await c.ExecuteAsync(new CommandDefinition("""
            DELETE FROM PEDIDOEXPORTACAO WHERE DTHREXPIRACAO<=@limite AND ESTADO='expirado'
            """, new { limite = now.AddDays(-1) }, cancellationToken: ct));
    }
}
