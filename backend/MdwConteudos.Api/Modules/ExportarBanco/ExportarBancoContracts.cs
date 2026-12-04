namespace MdwConteudos.Api.Modules.ExportarBanco;

public sealed record ExportarBancoConnectionRequest(
    string Host,
    int Port,
    string Database,
    string? User = null,
    string? Password = null,
    string? Charset = null);

public sealed record ExportarBancoTabelaRequest(
    string Host,
    int Port,
    string Database,
    string Tabela,
    string Formato,
    string? Escopo = null,
    int? CodMedico = null,
    string? User = null,
    string? Password = null,
    string? Charset = null);

public sealed record ExportarBancoTableItem(string Nome);

public sealed record ExportarBancoMedicoItem(int Codigo, string Nome);

public sealed record ExportarBancoCatalogoResult(
    string Summary,
    IReadOnlyList<ExportarBancoTableItem> Tabelas,
    bool MedicoDisponivel,
    IReadOnlyList<ExportarBancoMedicoItem> Medicos);
