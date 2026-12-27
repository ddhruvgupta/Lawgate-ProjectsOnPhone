namespace LegalDocSystem.Domain.Entities;

/// <summary>
/// One signed-in browser. Deleting it cascades to its refresh tokens, including any a parallel
/// refresh is adding, so signing out can't leave one behind.
/// </summary>
public class UserSession
{
    public int Id { get; set; }
    public int UserId { get; set; }

    public User User { get; set; } = null!;
    public ICollection<RefreshToken> RefreshTokens { get; set; } = new List<RefreshToken>();
}
