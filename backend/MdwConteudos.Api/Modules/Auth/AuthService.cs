using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Dapper;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using MdwConteudos.Api.Configuration;
using MdwConteudos.Api.Infrastructure;
using MdwConteudos.Api.Modules.Auditoria;

namespace MdwConteudos.Api.Modules.Auth;

public interface IAuthService
{
    Task<LoginResponse> LoginAsync(string identificacao, string senha, CancellationToken ct = default);
    Task<LoginResponse> RenewAsync(ClaimsPrincipal principal, CancellationToken ct = default);
    string CreateWebToken(SessionUser user);
    SessionUser? ParseWebToken(string token);
}

file class UsuarioRow
{
    public int CODUSUARIO { get; set; }
    public string NOME { get; set; } = "";
    public string PERFIL { get; set; } = "";
    public string SENHA { get; set; } = "";
    public string IDENTIFICACAO { get; set; } = "";
}

public class AuthService : IAuthService
{
    private readonly IFirebirdConnectionFactory _db;
    private readonly WebAuthOptions _auth;
    private readonly bool _development;
    private readonly AuditWriter? _audit;
    private readonly IHttpContextAccessor? _http;

    public AuthService(IFirebirdConnectionFactory db, IOptions<WebAuthOptions> auth, IHostEnvironment? environment = null,
        AuditWriter? audit = null, IHttpContextAccessor? http = null)
    {
        _db = db;
        _auth = auth.Value;
        _development = environment?.IsDevelopment() == true;
        _audit = audit;
        _http = http;
    }

    public async Task<LoginResponse> LoginAsync(string identificacao, string senha, CancellationToken ct = default)
    {
        var id = identificacao.Trim().ToLowerInvariant();
        if (IsDevUser(id, senha))
        {
            await using var devConn = await _db.OpenConnectionAsync(ct);
            var codUsuario = await devConn.QueryFirstOrDefaultAsync<int?>(
                "SELECT FIRST 1 CODUSUARIO FROM USUARIO WHERE LOWER(IDENTIFICACAO) = @id AND STATUS = -1",
                new { id });
            if (!codUsuario.HasValue)
            {
                await RecordLoginAsync(false, null, ct);
                return new LoginResponse(false, null, null, "O usuário de desenvolvimento não possui um cadastro ativo no banco.");
            }
            var devUser = new SessionUser(codUsuario.Value, _auth.DevName, _auth.DevRole);
            await RecordLoginAsync(true, devUser.CodUsuario, ct);
            return new LoginResponse(true, CreateWebToken(devUser, null, true), devUser, null);
        }

        var hash = PasswordHasher.Sha256Hex(senha);
        await using var conn = await _db.OpenConnectionAsync(ct);
        var matches = (await conn.QueryAsync<UsuarioRow>(new CommandDefinition(
            @"SELECT FIRST 2 CODUSUARIO, NOME, PERFIL, SENHA FROM USUARIO
              WHERE (LOWER(TRIM(IDENTIFICACAO)) = @id OR LOWER(TRIM(EMAIL)) = @id) AND STATUS = -1",
            new { id }, cancellationToken: ct))).ToList();
        // Reject ambiguous identifiers even if only one account has the supplied password.
        if (matches.Count != 1 || !CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(matches[0].SENHA ?? ""), Encoding.UTF8.GetBytes(hash)))
        {
            await RecordLoginAsync(false, null, ct);
            return new LoginResponse(false, null, null, "Usuário, e-mail ou senha inválidos.");
        }
        var row = matches[0];

        var user = new SessionUser(row.CODUSUARIO, row.NOME, row.PERFIL);
        await RecordLoginAsync(true, user.CodUsuario, ct);
        return new LoginResponse(true, CreateWebToken(user), user, null);
    }

    private async Task RecordLoginAsync(bool success, int? actorId, CancellationToken ct)
    {
        if (_audit is null) return;
        if (AuditRequest.Get(_http?.HttpContext) is { } state) state.SecurityRecorded = true;
        await _audit.TryRecordAsync("autenticacao", "login", success ? "sucesso" : "falha", success ? null : "credenciais_invalidas", actorId, ct);
    }

    private bool IsDevUser(string normalizedIdentificacao, string senha)
    {
        if (!_development || !_auth.DevUserEnabled) return false;
        if (string.IsNullOrWhiteSpace(_auth.DevUsername) || string.IsNullOrWhiteSpace(_auth.DevPassword)) return false;
        return normalizedIdentificacao == _auth.DevUsername.Trim().ToLowerInvariant()
            && senha == _auth.DevPassword;
    }

    public async Task<LoginResponse> RenewAsync(ClaimsPrincipal principal, CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (!int.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var codUsuario) || codUsuario <= 0
            || !long.TryParse(principal.FindFirstValue(JwtRegisteredClaimNames.Exp), out var expires) || expires <= now)
            return new LoginResponse(false, null, null, "Sessão expirada.");

        await using var conn = await _db.OpenConnectionAsync(ct);
        var row = await conn.QuerySingleOrDefaultAsync<UsuarioRow>(new CommandDefinition(
            @"SELECT CODUSUARIO, NOME, PERFIL, IDENTIFICACAO FROM USUARIO
              WHERE CODUSUARIO = @codUsuario AND STATUS = -1",
            new { codUsuario }, cancellationToken: ct));
        if (row is null) return new LoginResponse(false, null, null, "Sessão expirada.");

        var dev = principal.HasClaim("login_dev", "1") && _development && _auth.DevUserEnabled
            && !string.IsNullOrWhiteSpace(_auth.DevUsername)
            && string.Equals(row.IDENTIFICACAO.Trim(), _auth.DevUsername.Trim(), StringComparison.OrdinalIgnoreCase);
        var user = dev ? new SessionUser(codUsuario, _auth.DevName, _auth.DevRole)
            : new SessionUser(codUsuario, row.NOME, row.PERFIL);
        return new LoginResponse(true, CreateWebToken(user, principal.FindFirstValue("mdw_session"), dev), user, null);
    }

    public string CreateWebToken(SessionUser user) => CreateWebToken(user, null, false);

    private string CreateWebToken(SessionUser user, string? sessionId, bool dev)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_auth.JwtSecret));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var now = DateTimeOffset.UtcNow;
        var claims = new List<Claim>
        {
            new Claim(ClaimTypes.NameIdentifier, user.CodUsuario.ToString()),
            new Claim(ClaimTypes.Name, user.Nome),
            new Claim(ClaimTypes.Role, user.Role),
            new Claim("mdw_session", sessionId ?? Guid.NewGuid().ToString("N")),
            new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
            new Claim(JwtRegisteredClaimNames.Iat, now.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture), ClaimValueTypes.Integer64)
        };
        if (dev) claims.Add(new Claim("login_dev", "1"));
        var token = new JwtSecurityToken(
            _auth.Issuer,
            _auth.Audience,
            claims,
            expires: now.UtcDateTime.AddMinutes(_auth.ExpirationMinutes),
            signingCredentials: creds);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public SessionUser? ParseWebToken(string token)
    {
        try
        {
            var handler = new JwtSecurityTokenHandler();
            var principal = handler.ValidateToken(token, new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = _auth.Issuer,
                ValidateAudience = true,
                ValidAudience = _auth.Audience,
                ValidateIssuerSigningKey = true,
                IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_auth.JwtSecret)),
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromMinutes(1)
            }, out _);
            var id = int.Parse(principal.FindFirst(ClaimTypes.NameIdentifier)!.Value);
            var nome = principal.FindFirst(ClaimTypes.Name)!.Value;
            var role = principal.FindFirst(ClaimTypes.Role)!.Value;
            return new SessionUser(id, nome, role);
        }
        catch
        {
            return null;
        }
    }
}
