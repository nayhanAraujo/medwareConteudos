namespace MdwConteudos.Exportacao;

public static class ProtocoloExportacao
{
    public const long LimiteArquivo = 100 * 1024 * 1024;
    public const int LimiteTabelas = 128;
    public const string Reservado = "executando";
    public const string Concluido = "concluido";
}

public sealed record AtivacaoConector(string Codigo);
public sealed record CredencialConector(long Conector, string Token);
public sealed record PedidoExportacao(string Tipo, string[]? Tabelas = null, string? Formato = null,
    string? Escopo = null, int? CodMedico = null);
public sealed record TrabalhoExportacao(long Id, string Reserva, PedidoExportacao Pedido);
public sealed record ProgressoExportacao(string Reserva, int TabelasConcluidas);
public sealed record CatalogoConector(string Reserva, ExportarBancoCatalogoResult Catalogo);
public sealed record FalhaExportacao(string Reserva, string Codigo);
