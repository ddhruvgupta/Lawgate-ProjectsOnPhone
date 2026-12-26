using System.Text.Json.Serialization;

namespace LegalDocSystem.Application.DTOs.Auth;

public class TokenResponseDto
{
    public string Token { get; set; } = string.Empty;
    // Sent only as an HttpOnly cookie: a refresh token in the body would be readable by page scripts.
    [JsonIgnore]
    public string RefreshToken { get; set; } = string.Empty;
    [JsonIgnore]
    public DateTime RefreshTokenExpiresAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public UserDto User { get; set; } = null!;
}
