namespace LegalDocSystem.Domain.Entities;

/// <summary>
/// One signed-in browser. A user has a row per device, so signing in on one doesn't sign out another.
/// </summary>
public class RefreshToken
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string TokenHash { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }

    public User User { get; set; } = null!;
}
