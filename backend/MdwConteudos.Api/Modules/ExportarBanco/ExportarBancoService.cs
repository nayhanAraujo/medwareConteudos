using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Dapper;
using FirebirdSql.Data.FirebirdClient;

namespace MdwConteudos.Api.Modules.ExportarBanco;

public interface IExportarBancoService
{
    Task<ExportarBancoCatalogoResult> ListarCatalogoAsync(ExportarBancoConnectionRequest request, CancellationToken ct);
    Task ExportarTabelaAsync(
        ExportarBancoTabelaRequest request,
        Stream output,
        Action<string, string> onReady,
        CancellationToken ct);
}

public sealed class ExportarBancoService : IExportarBancoService
{
    public const string DefaultUser = "SYSDBA";
    public const string DefaultPassword = "masterkey";
    private static readonly Regex TableNamePattern = new("^[A-Z][A-Z0-9_]*$", RegexOptions.Compiled);

    public async Task<ExportarBancoCatalogoResult> ListarCatalogoAsync(ExportarBancoConnectionRequest request, CancellationToken ct)
    {
        request = WithDefaults(request);
        Validate(request);
        await using var connection = await OpenAsync(request, ct);

        var tabelas = (await connection.QueryAsync<string>(new CommandDefinition("""
            SELECT TRIM(RDB$RELATION_NAME)
            FROM RDB$RELATIONS
            WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0
              AND RDB$VIEW_BLR IS NULL
            ORDER BY 1
            """, cancellationToken: ct)))
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => new ExportarBancoTableItem(name.Trim()))
            .ToList();

        var medicoDisponivel = await TableExistsAsync(connection, "MEDICO", ct)
            && await ColumnExistsAsync(connection, "MEDICO", "CODMEDICO", ct)
            && await ColumnExistsAsync(connection, "MEDICO", "NOME", ct);
        var medicos = new List<ExportarBancoMedicoItem>();
        if (medicoDisponivel)
        {
            medicos = (await connection.QueryAsync<ExportarBancoMedicoItem>(new CommandDefinition("""
                SELECT CODMEDICO AS Codigo,
                       TRIM(COALESCE(NOME, '')) AS Nome
                FROM MEDICO
                ORDER BY 2, 1
                """, cancellationToken: ct))).ToList();
        }

        var summary = $"{request.User!.Trim()}@{request.Host.Trim()}:{request.Port} · {request.Database.Trim()}";
        return new ExportarBancoCatalogoResult(summary, tabelas, medicoDisponivel, medicos);
    }

    public async Task ExportarTabelaAsync(
        ExportarBancoTabelaRequest request,
        Stream output,
        Action<string, string> onReady,
        CancellationToken ct)
    {
        var connectionRequest = WithDefaults(new ExportarBancoConnectionRequest(
            request.Host,
            request.Port,
            request.Database,
            request.User,
            request.Password,
            request.Charset));
        Validate(connectionRequest);

        var tableName = NormalizeTableName(request.Tabela);
        var format = NormalizeFormat(request.Formato);
        var contentType = format == "json"
            ? "application/json; charset=utf-8"
            : "text/csv; charset=utf-8";
        var fileName = $"{tableName}.{(format == "json" ? "json" : "csv")}";

        await using var connection = await OpenAsync(connectionRequest, ct);
        if (!await TableExistsAsync(connection, tableName, ct))
            throw new ExportarBancoValidationException($"A tabela '{tableName}' não existe neste banco.");

        await using var command = await CreateExportCommandAsync(connection, tableName, request, ct);
        await using var reader = await command.ExecuteReaderAsync(ct);

        onReady(fileName, contentType);

        await using var writer = new StreamWriter(output, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), leaveOpen: true)
        {
            // DBeaver "Delimitador linha = default" no Windows → CRLF
            NewLine = "\r\n"
        };
        if (format == "json")
            await WriteJsonAsync(reader, writer, tableName, ct);
        else
            await WriteCsvAsync(reader, writer, ct);

        await writer.FlushAsync(ct);
    }

    private static async Task<FbCommand> CreateExportCommandAsync(
        FbConnection connection,
        string tableName,
        ExportarBancoTabelaRequest request,
        CancellationToken ct)
    {
        var escopo = NormalizeEscopo(request.Escopo);
        var command = connection.CreateCommand();
        command.CommandTimeout = 0;

        if (escopo == "geral")
        {
            command.CommandText = $"SELECT * FROM {tableName}";
            return command;
        }

        if (request.CodMedico is null or <= 0)
            throw new ExportarBancoValidationException("Informe o médico para exportação por médico.");

        var codMedico = request.CodMedico.Value;
        switch (tableName)
        {
            case "AGENDA":
            {
                var nomeMedico = await ResolverNomeMedicoAsync(connection, codMedico, ct);
                command.CommandText = """
                    SELECT *
                    FROM AGENDA A
                    WHERE A.UCASE_DESCRICAO CONTAINING @nomeMedico
                    """;
                command.Parameters.Add("@nomeMedico", FbDbType.VarChar, 200).Value = nomeMedico;
                break;
            }
            case "AGENDAMENTO":
                command.CommandText = """
                    SELECT *
                    FROM AGENDAMENTO AG
                    WHERE AG.CODMEDICO = @codMedico
                    """;
                command.Parameters.Add("@codMedico", FbDbType.Integer).Value = codMedico;
                break;
            case "MEDICO":
                command.CommandText = """
                    SELECT *
                    FROM MEDICO M
                    WHERE M.CODMEDICO = @codMedico
                    """;
                command.Parameters.Add("@codMedico", FbDbType.Integer).Value = codMedico;
                break;
            case "PACIENTE":
                // EXISTS evita linhas duplicadas quando o paciente tem vários agendamentos.
                command.CommandText = """
                    SELECT *
                    FROM PACIENTE P
                    WHERE EXISTS (
                        SELECT 1
                        FROM AGENDAMENTO AG
                        WHERE AG.CODPACIENTE = P.CODPACIENTE
                          AND AG.CODMEDICO = @codMedico
                    )
                    """;
                command.Parameters.Add("@codMedico", FbDbType.Integer).Value = codMedico;
                break;
            case "LAUDO":
                command.CommandText = """
                    SELECT L.*
                    FROM LAUDO L
                    JOIN AGENDAMENTO AG ON AG.CODAGENDAMENTO = L.CODAGENDAMENTO
                    WHERE AG.CODMEDICO = @codMedico
                    """;
                command.Parameters.Add("@codMedico", FbDbType.Integer).Value = codMedico;
                break;
            case "HISTORICOLAUDO":
                command.CommandText = """
                    SELECT HL.*
                    FROM HISTORICOLAUDO HL
                    JOIN LAUDO L ON L.CODLAUDO = HL.CODLAUDO
                    JOIN AGENDAMENTO AG ON AG.CODAGENDAMENTO = L.CODAGENDAMENTO
                    WHERE AG.CODMEDICO = @codMedico
                    """;
                command.Parameters.Add("@codMedico", FbDbType.Integer).Value = codMedico;
                break;
            case "STATUSAGENDAMENTO":
                command.CommandText = """
                    SELECT *
                    FROM STATUSAGENDAMENTO SA
                    WHERE SA.CODSTATUSPAI IS NULL
                    """;
                break;
            case "OPERADORA":
            case "PROCEDIMENTO":
            case "PLANOOPERADORA":
                // TODAS — sem filtro por médico.
                command.CommandText = $"SELECT * FROM {tableName}";
                break;
            default:
                // Demais tabelas selecionadas: exportação completa.
                command.CommandText = $"SELECT * FROM {tableName}";
                break;
        }

        return command;
    }

    private static async Task<string> ResolverNomeMedicoAsync(FbConnection connection, int codMedico, CancellationToken ct)
    {
        var nome = await connection.ExecuteScalarAsync<string?>(new CommandDefinition("""
            SELECT TRIM(COALESCE(NOME, ''))
            FROM MEDICO
            WHERE CODMEDICO = @codMedico
            """, new { codMedico }, cancellationToken: ct));

        if (string.IsNullOrWhiteSpace(nome))
            throw new ExportarBancoValidationException($"Médico {codMedico} não encontrado.");

        // UCASE_DESCRICAO + CONTAINING: usa o nome em maiúsculas sem espaços extras.
        return nome.Trim().ToUpperInvariant();
    }

    private static string NormalizeEscopo(string? escopo)
    {
        var normalized = (escopo ?? "geral").Trim().ToLowerInvariant();
        if (normalized is not ("geral" or "medico"))
            throw new ExportarBancoValidationException("Escopo inválido. Use geral ou medico.");
        return normalized;
    }

    private static async Task WriteCsvAsync(FbDataReader reader, StreamWriter writer, CancellationToken ct)
    {
        var fieldCount = reader.FieldCount;
        var headers = Enumerable.Range(0, fieldCount).Select(reader.GetName).ToArray();
        var stringFields = Enumerable.Range(0, fieldCount).Select(i => IsCsvStringField(reader, i)).ToArray();
        var scales = ReadNumericScales(reader);

        // DBeaver exporta o cabeçalho (label) sempre entre aspas.
        await writer.WriteLineAsync(string.Join(',', headers.Select(QuoteCsv)));

        while (await reader.ReadAsync(ct))
        {
            ct.ThrowIfCancellationRequested();
            var values = new string[fieldCount];
            for (var i = 0; i < fieldCount; i++)
                values[i] = EscapeCsvCell(FormatCsvCell(reader, i, scales[i]), stringFields[i]);
            await writer.WriteLineAsync(string.Join(',', values));
        }
    }

    /// <summary>
    /// Formato alinhado ao Data Transfer JSON do DBeaver:
    /// { "TABELA": [ { "COL" : valor, ... }, ... ]}
    /// </summary>
    private static async Task WriteJsonAsync(
        FbDataReader reader,
        StreamWriter writer,
        string tableName,
        CancellationToken ct)
    {
        var fieldCount = reader.FieldCount;
        var names = Enumerable.Range(0, fieldCount).Select(reader.GetName).ToArray();
        var scales = ReadNumericScales(reader);

        // DBeaver JSON usa LF (sem CR).
        await writer.WriteAsync("{\n\"");
        await writer.WriteAsync(tableName);
        await writer.WriteAsync("\": [");

        var first = true;
        while (await reader.ReadAsync(ct))
        {
            ct.ThrowIfCancellationRequested();
            if (!first)
                await writer.WriteAsync(',');
            first = false;
            await writer.WriteAsync("\n\t{\n");

            for (var i = 0; i < fieldCount; i++)
            {
                if (i > 0)
                    await writer.WriteAsync(",\n");
                await writer.WriteAsync("\t\t\"");
                await writer.WriteAsync(names[i]);
                await writer.WriteAsync("\" : ");
                await writer.WriteAsync(FormatJsonValue(reader, i, scales[i]));
            }

            await writer.WriteAsync("\n\t}");
        }

        // DBeaver fecha o arquivo com ]}\n após o último registro (ou array vazio).
        await writer.WriteAsync("\n]}\n");
    }

    private static string FormatJsonValue(FbDataReader reader, int ordinal, int numericScale)
    {
        if (reader.IsDBNull(ordinal))
            return "null";

        var value = reader.GetValue(ordinal);
        return value switch
        {
            bool b => b ? "-1" : "0",
            byte or sbyte or short or ushort or int or uint or long or ulong
                => Convert.ToInt64(value, CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture),
            decimal d => FormatDecimal(d, numericScale),
            float or double => FormatDecimal(Convert.ToDecimal(value, CultureInfo.InvariantCulture), numericScale),
            DateTime dt => QuoteJsonString(FormatJsonDateTimeUtc(dt)),
            DateOnly dateOnly => QuoteJsonString(dateOnly.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
            TimeOnly timeOnly => QuoteJsonString(timeOnly.ToString("HH:mm:ss.fff", CultureInfo.InvariantCulture)),
            Guid guid => QuoteJsonString(guid.ToString("D")),
            byte[] bytes => bytes.Length == 0 ? "null" : QuoteJsonString(Convert.ToHexString(bytes)),
            _ => QuoteJsonString(Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty)
        };
    }

    private static string FormatJsonDateTimeUtc(DateTime dt)
    {
        // DBeaver trata o timestamp Firebird como relógio local e aplica o offset atual
        // (evita divergência histórica em datas sentinela tipo 1899-12-30).
        var wall = dt.Kind == DateTimeKind.Utc
            ? dt.ToLocalTime()
            : DateTime.SpecifyKind(dt, DateTimeKind.Unspecified);
        var offset = TimeZoneInfo.Local.GetUtcOffset(DateTime.UtcNow);
        var utc = wall - offset;
        return utc.ToString("yyyy-MM-ddTHH:mm:ss.fff", CultureInfo.InvariantCulture) + "Z";
    }

    private static string QuoteJsonString(string value)
    {
        var sb = new StringBuilder(value.Length + 8);
        sb.Append('"');
        foreach (var ch in value)
        {
            switch (ch)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '/': sb.Append("\\/"); break; // DBeaver escapa barra
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (ch < 0x20)
                        sb.Append("\\u").Append(((int)ch).ToString("x4", CultureInfo.InvariantCulture));
                    else
                        sb.Append(ch);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    /// <summary>Formatação alinhada ao Data Transfer CSV do DBeaver (aspas sob demanda, NULL vazio, números sem locale).</summary>
    private static string FormatCsvCell(FbDataReader reader, int ordinal, int numericScale)
    {
        if (reader.IsDBNull(ordinal))
            return string.Empty; // String NULL = (vazio)

        var value = reader.GetValue(ordinal);
        return value switch
        {
            DateTime dt => dt.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture),
            DateOnly dateOnly => dateOnly.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            TimeOnly timeOnly => timeOnly.ToString("HH:mm:ss.fff", CultureInfo.InvariantCulture),
            // Flags Firebird/DBeaver saem como -1/0, não true/false.
            bool b => b ? "-1" : "0",
            byte[] bytes => Convert.ToHexString(bytes),
            decimal d => FormatDecimal(d, numericScale),
            float or double => FormatDecimal(Convert.ToDecimal(value, CultureInfo.InvariantCulture), numericScale),
            IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture) ?? string.Empty,
            _ => Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty
        };
    }

    private static string FormatDecimal(decimal value, int scale)
    {
        if (scale > 0)
            return value.ToString("0." + new string('0', scale), CultureInfo.InvariantCulture);
        // Preserva casas presentes no valor (ex.: 480.0000 vindo do provider).
        return value.ToString(CultureInfo.InvariantCulture);
    }

    private static int[] ReadNumericScales(FbDataReader reader)
    {
        var scales = new int[reader.FieldCount];
        var schema = reader.GetSchemaTable();
        if (schema is null)
            return scales;

        for (var i = 0; i < reader.FieldCount && i < schema.Rows.Count; i++)
        {
            var raw = schema.Rows[i]["NumericScale"];
            if (raw is DBNull or null)
                continue;
            var scale = Convert.ToInt32(raw, CultureInfo.InvariantCulture);
            if (scale > 0)
                scales[i] = scale;
        }

        return scales;
    }

    private static bool IsCsvStringField(FbDataReader reader, int ordinal)
    {
        var type = reader.GetFieldType(ordinal);
        return type == typeof(string) || type == typeof(char) || type == typeof(Guid);
    }

    private static readonly Regex NumericLookingValue = new(
        @"^-?\d+(\.\d+)?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static string QuoteCsv(string value)
        => $"\"{(value ?? string.Empty).Replace("\"", "\"\"", StringComparison.Ordinal)}\"";

    /// <summary>
    /// Aspas sempre = não; aspas sob demanda (vírgula/aspas/quebra) e em strings com aparência numérica
    /// (como o DBeaver faz com CPF/códigos: "03649665999", "10101012").
    /// </summary>
    private static string EscapeCsvCell(string value, bool isStringField)
    {
        if (value.Length == 0)
            return value;

        var needsQuotes = value.IndexOfAny(['"', ',', '\r', '\n']) >= 0
            || (isStringField && NumericLookingValue.IsMatch(value));

        return needsQuotes ? QuoteCsv(value) : value;
    }

    private static string NormalizeTableName(string? tableName)
    {
        var normalized = (tableName ?? string.Empty).Trim().ToUpperInvariant();
        if (!TableNamePattern.IsMatch(normalized))
            throw new ExportarBancoValidationException("Nome de tabela inválido.");
        return normalized;
    }

    private static string NormalizeFormat(string? format)
    {
        var normalized = (format ?? string.Empty).Trim().ToLowerInvariant();
        if (normalized is not ("csv" or "json"))
            throw new ExportarBancoValidationException("Formato inválido. Use csv ou json.");
        return normalized;
    }

    private static ExportarBancoConnectionRequest WithDefaults(ExportarBancoConnectionRequest request)
        => request with
        {
            Host = string.IsNullOrWhiteSpace(request.Host) ? "127.0.0.1" : request.Host.Trim(),
            User = string.IsNullOrWhiteSpace(request.User) ? DefaultUser : request.User.Trim(),
            Password = string.IsNullOrWhiteSpace(request.Password) ? DefaultPassword : request.Password,
            Charset = string.IsNullOrWhiteSpace(request.Charset) ? "ISO8859_1" : request.Charset.Trim()
        };

    private static void Validate(ExportarBancoConnectionRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Host) || string.IsNullOrWhiteSpace(request.Database))
            throw new ExportarBancoValidationException("Host, porta e caminho do banco são obrigatórios.");
        if (request.Port is < 1 or > 65535)
            throw new ExportarBancoValidationException("A porta deve estar entre 1 e 65535.");
    }

    private static async Task<FbConnection> OpenAsync(ExportarBancoConnectionRequest request, CancellationToken ct)
    {
        Exception? firstFailure = null;
        foreach (var charset in CharsetsToTry(request.Charset))
        {
            var connection = new FbConnection(BuildConnectionString(request, charset));
            try
            {
                await connection.OpenAsync(ct);
                return connection;
            }
            catch (Exception ex)
            {
                firstFailure ??= ex;
                await connection.DisposeAsync();
            }
        }

        throw new ExportarBancoConnectionException(
            $"Não foi possível conectar ao Firebird em {request.Host.Trim()}:{request.Port}. "
            + $"Confirme o caminho do banco, se o serviço Firebird está em execução e se a porta {request.Port} "
            + "está liberada no Firewall do Windows nesta máquina.",
            firstFailure);
    }

    private static async Task<bool> TableExistsAsync(FbConnection connection, string tableName, CancellationToken ct)
        => await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM RDB$RELATIONS WHERE TRIM(RDB$RELATION_NAME)=@name AND COALESCE(RDB$SYSTEM_FLAG,0)=0",
            new { name = tableName.Trim().ToUpperInvariant() },
            cancellationToken: ct)) > 0;

    private static async Task<bool> ColumnExistsAsync(FbConnection connection, string tableName, string columnName, CancellationToken ct)
        => await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM RDB$RELATION_FIELDS WHERE TRIM(RDB$RELATION_NAME)=@table AND TRIM(RDB$FIELD_NAME)=@column",
            new { table = tableName.Trim().ToUpperInvariant(), column = columnName.Trim().ToUpperInvariant() },
            cancellationToken: ct)) > 0;

    private static string BuildConnectionString(ExportarBancoConnectionRequest request, string charset)
        => new FbConnectionStringBuilder
        {
            DataSource = request.Host.Trim(),
            Port = request.Port,
            Database = request.Database.Trim(),
            UserID = request.User!.Trim(),
            Password = request.Password!,
            Charset = charset,
            Dialect = 3,
            Pooling = false
        }.ConnectionString;

    private static IEnumerable<string> CharsetsToTry(string? requested)
    {
        var first = string.IsNullOrWhiteSpace(requested) ? "UTF8" : requested.Trim().ToUpperInvariant();
        yield return first;
        if (!first.Equals("ISO8859_1", StringComparison.OrdinalIgnoreCase))
            yield return "ISO8859_1";
    }
}

public sealed class ExportarBancoValidationException(string message) : Exception(message);

public sealed class ExportarBancoConnectionException(string message, Exception? innerException = null)
    : Exception(message, innerException);
