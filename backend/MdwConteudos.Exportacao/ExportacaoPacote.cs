using System.IO.Compression;

namespace MdwConteudos.Exportacao;

public static class ExportacaoPacote
{
    public static async Task CriarAsync(IExportarBancoService service, ExportarBancoConnectionRequest connection,
        IReadOnlySet<string> autorizadas, PedidoExportacao pedido, Stream destino, Action<int> progresso, CancellationToken ct)
    {
        if (pedido.Tabelas is not { Length: > 0 and <= ProtocoloExportacao.LimiteTabelas } tabelas ||
            tabelas.Any(tabela => !ExportarBancoService.NomeTabelaValido(tabela) || !autorizadas.Contains(tabela)) ||
            tabelas.Distinct(StringComparer.Ordinal).Count() != tabelas.Length ||
            pedido.Formato is not ("csv" or "json") || pedido.Escopo is not ("geral" or "medico") ||
            (pedido.Escopo == "medico" && (pedido.CodMedico is not > 0 || tabelas.Any(t => !ExportarBancoService.PermiteEscopoMedico(t)))))
            throw new ExportarBancoValidationException("Tabelas, formato ou escopo não autorizados.");
        using var zip = new ZipArchive(new EscritaLimitada(destino, new LimiteBytes()), ZipArchiveMode.Create, leaveOpen: true);
        var limiteConteudo = new LimiteBytes();
        for (var index = 0; index < tabelas.Length; index++)
        {
            ct.ThrowIfCancellationRequested();
            var tabela = tabelas[index];
            var entry = zip.CreateEntry($"{tabela}.{pedido.Formato}", CompressionLevel.Fastest);
            await using (var output = entry.Open())
                await service.ExportarTabelaAsync(new(connection.Host, connection.Port, connection.Database,
                    tabela, pedido.Formato, pedido.Escopo, pedido.CodMedico, connection.User, connection.Password, connection.Charset),
                    new EscritaLimitada(output, limiteConteudo), (_, _) => { }, ct);
            progresso(index + 1);
        }
    }

    private sealed class LimiteBytes
    {
        public long Total { get; private set; }
        public void Somar(int quantidade)
        {
            Total += quantidade;
            if (Total > ProtocoloExportacao.LimiteArquivo) throw new ExportacaoLimiteException();
        }
    }

    // Forward-only: ZIP generation uses data descriptors and each written byte counts once.
    private sealed class EscritaLimitada(Stream stream, LimiteBytes limite) : Stream
    {
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() => stream.Flush();
        public override Task FlushAsync(CancellationToken ct) => stream.FlushAsync(ct);
        public override void Write(byte[] buffer, int offset, int count) => Write(buffer.AsSpan(offset, count));
        public override void Write(ReadOnlySpan<byte> buffer)
        {
            limite.Somar(buffer.Length);
            stream.Write(buffer);
        }
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken ct)
            => WriteAsync(buffer.AsMemory(offset, count), ct).AsTask();
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default)
        {
            limite.Somar(buffer.Length);
            return stream.WriteAsync(buffer, ct);
        }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}

public sealed class ExportacaoLimiteException() : IOException("A exportação ultrapassou 100 MiB.");
