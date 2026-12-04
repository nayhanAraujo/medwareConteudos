using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using MdwConteudos.Exportacao;
using MdwConteudos.Api.Infrastructure;

namespace MdwConteudos.Api.Modules.ExportarBanco;

public sealed class ExportacaoArquivos(IConfiguration configuration, IWebHostEnvironment environment)
{
    public bool Habilitado => configuration.GetValue<bool>("Exportacao:Conector:Habilitado");
    private string Raiz
    {
        get
        {
            var configured = configuration["Exportacao:Conector:Diretorio"];
            if (string.IsNullOrWhiteSpace(configured) || !Path.IsPathFullyQualified(configured))
                throw new InvalidOperationException("Configure um diretório privado absoluto para exportação.");
            var full = Path.GetFullPath(configured);
            var dataRoot = MigrationRootResolver.ResolveMigrationRoot(configuration, environment.ContentRootPath);
            var legacyRoot = MigrationRootResolver.ResolveLegacyRoot(configuration, dataRoot, environment.ContentRootPath);
            foreach (var root in new[] { environment.ContentRootPath, environment.WebRootPath,
                MigrationRootResolver.StaticRoot(dataRoot), legacyRoot is null ? null : Path.Combine(legacyRoot, "static") })
            {
                if (string.IsNullOrWhiteSpace(root)) continue;
                var relative = Path.GetRelativePath(Path.GetFullPath(root), full);
                if (!Path.IsPathRooted(relative) && relative != ".." && !relative.StartsWith(".." + Path.DirectorySeparatorChar))
                    throw new InvalidOperationException("O diretório de exportações deve ficar fora da aplicação e dos arquivos públicos.");
            }
            if (File.GetAttributes(Directory.CreateDirectory(full).FullName).HasFlag(FileAttributes.ReparsePoint))
                throw new InvalidOperationException("O diretório de exportações deve ser um diretório físico.");
            return full;
        }
    }

    public void ValidarDiretorio() => _ = Raiz;

    private string PathFor(string chave, string extensao)
        => ExportacaoStore.IsHex(chave, 32) ? Path.Combine(Raiz, chave + extensao) : throw new ArgumentException(nameof(chave));

    public Stream? Abrir(string chave)
    {
        try
        {
            return new FileStream(PathFor(chave, ".zip"), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete,
                bufferSize: 65536, FileOptions.Asynchronous | FileOptions.SequentialScan);
        }
        catch (FileNotFoundException) { return null; }
    }

    public async Task<string> ReceberAsync(Stream body, long length, string sha256, string pedidoJson, CancellationToken ct)
    {
        if (length is <= 0 or > ProtocoloExportacao.LimiteArquivo || !ExportacaoStore.IsHex(sha256, 64))
            throw new InvalidDataException();
        var id = Guid.NewGuid().ToString("N");
        var parcial = PathFor(id, ".part");
        try
        {
            await using (var file = new FileStream(parcial, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536, true))
            {
                var buffer = new byte[65536];
                long total = 0;
                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                int read;
                while ((read = await body.ReadAsync(buffer, ct)) > 0)
                {
                    total += read;
                    if (total > length) throw new InvalidDataException();
                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), ct);
                }
                if (total != length || !Convert.ToHexString(hash.GetHashAndReset()).Equals(sha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                file.Position = 0;
                await ValidarZipAsync(file, pedidoJson, buffer, ct);
            }
            File.Move(parcial, PathFor(id, ".zip"));
            return id;
        }
        finally { File.Delete(parcial); }
    }

    private static async Task ValidarZipAsync(Stream file, string pedidoJson, byte[] buffer, CancellationToken ct)
    {
        var pedido = JsonSerializer.Deserialize<PedidoExportacao>(pedidoJson, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var expected = pedido.Tabelas!.Select(t => $"{t}.{pedido.Formato}").ToHashSet(StringComparer.Ordinal);
        using var zip = new ZipArchive(file, ZipArchiveMode.Read, leaveOpen: true);
        if (zip.Entries.Count != expected.Count) throw new InvalidDataException();
        long total = 0;
        foreach (var entry in zip.Entries)
        {
            if (!expected.Remove(entry.FullName) || entry.Length > ProtocoloExportacao.LimiteArquivo - total)
                throw new InvalidDataException();
            await using var content = entry.Open();
            long size = 0;
            int read;
            while ((read = await content.ReadAsync(buffer, ct)) > 0)
            {
                size += read;
                total += read;
                if (size > entry.Length || total > ProtocoloExportacao.LimiteArquivo) throw new InvalidDataException();
            }
            if (size != entry.Length) throw new InvalidDataException();
        }
    }

    public void Excluir(string chave) => File.Delete(PathFor(chave, ".zip"));

    public void Limpar(DateTime agora)
    {
        var limite = agora.AddHours(-1);
        foreach (var file in new DirectoryInfo(Raiz).EnumerateFiles())
        {
            if (file.Extension is not (".zip" or ".part") ||
                !ExportacaoStore.IsHex(Path.GetFileNameWithoutExtension(file.Name), 32) ||
                file.Attributes.HasFlag(FileAttributes.ReparsePoint) || file.LastWriteTimeUtc >= limite) continue;
            try { file.Delete(); }
            catch (IOException) { /* A transferência ainda pode estar usando o arquivo. */ }
        }
    }
}

internal sealed class LimpezaExportacao(IServiceScopeFactory scopes, ExportacaoArquivos arquivos,
    TimeProvider clock, ILogger<LimpezaExportacao> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!arquivos.Habilitado) return;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        do
        {
            try
            {
                using var scope = scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<ExportacaoStore>().LimparAsync(stoppingToken);
                arquivos.Limpar(clock.GetUtcNow().UtcDateTime);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception ex) { logger.LogWarning("Falha na limpeza de exportações ({Tipo}).", ex.GetType().Name); }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
