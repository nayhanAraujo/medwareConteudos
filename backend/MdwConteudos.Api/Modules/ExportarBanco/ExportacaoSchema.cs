using Dapper;
using MdwConteudos.Api.Infrastructure;

namespace MdwConteudos.Api.Modules.ExportarBanco;

public static class ExportacaoSchema
{
    public static async Task MigrateAsync(IFirebirdConnectionFactory db, CancellationToken ct)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var resource = typeof(ExportacaoSchema).Assembly.GetManifestResourceStream("exportacao-conector.sql")
            ?? throw new InvalidOperationException("Migração de exportação ausente.");
        using var reader = new StreamReader(resource);
        var script = await reader.ReadToEndAsync(ct);
        var start = script.IndexOf("EXECUTE BLOCK AS", StringComparison.Ordinal);
        var end = script.IndexOf("END^", start, StringComparison.Ordinal);
        await connection.ExecuteAsync(new CommandDefinition(script[start..(end + 3)], transaction: transaction, cancellationToken: ct));
        await transaction.CommitAsync(ct);
        await ValidateAsync(db, ct);
    }

    public static async Task ValidateAsync(IFirebirdConnectionFactory db, CancellationToken ct)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        var count = await connection.ExecuteScalarAsync<int>(new CommandDefinition("""
            SELECT COUNT(*) FROM RDB$RELATION_CONSTRAINTS
            WHERE RDB$CONSTRAINT_NAME IN ('PK_CONECTOREXPORTACAO','PK_CLIENTE_USUARIOEXPORTACAO','PK_PEDIDOEXPORTACAO',
                'FK_EXP_CONECTOR_CLIENTE','FK_EXP_VINCULO_CLIENTE','FK_EXP_VINCULO_USUARIO','FK_EXP_PEDIDO_CONECTOR','FK_EXP_PEDIDO_USUARIO')
            """, cancellationToken: ct));
        if (count != 8)
            throw new InvalidOperationException("Esquema de exportação incompleto. Aplique a migração central autorizada.");
    }
}
