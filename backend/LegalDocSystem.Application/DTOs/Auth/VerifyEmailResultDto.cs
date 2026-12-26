namespace LegalDocSystem.Application.DTOs.Auth;

/// <summary>
/// Result of a successful email verification. The token identifies the account,
/// which may not be the account signed in on the client (e.g. someone signed in
/// as B opens A's link), so the client uses UserId to decide whether to update
/// its signed-in user.
/// </summary>
public class VerifyEmailResultDto
{
    public int UserId { get; set; }
}
