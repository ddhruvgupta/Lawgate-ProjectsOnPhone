namespace LegalDocSystem.Domain.Entities;

/// <summary>
/// A refresh token of a session. Each use adds a new one and soon retires the used one.
/// </summary>
public class RefreshToken
{
    public int Id { get; set; }
    public int SessionId { get; set; }
    public string TokenHash { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }

    public UserSession Session { get; set; } = null!;
}
