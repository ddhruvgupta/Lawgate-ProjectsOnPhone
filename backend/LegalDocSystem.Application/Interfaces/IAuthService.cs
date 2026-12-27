using LegalDocSystem.Application.DTOs.Auth;

namespace LegalDocSystem.Application.Interfaces;

public interface IAuthService
{
    Task<TokenResponseDto> RegisterAsync(RegisterDto registerDto);
    Task<TokenResponseDto> LoginAsync(LoginDto loginDto);
    Task<TokenResponseDto> RefreshTokenAsync(string refreshToken);
    /// <summary>Ends the session the refresh token belongs to. Does nothing if it is unknown.</summary>
    Task LogoutAsync(string refreshToken);
    Task<bool> ValidateTokenAsync(string token);
    Task ForgotPasswordAsync(string email);
    Task<bool> ResetPasswordAsync(string token, string newPassword);
    /// <summary>Verifies the account the token belongs to. Returns that user's id, or null if the token is invalid or expired.</summary>
    Task<int?> VerifyEmailAsync(string token);
    Task ResendVerificationEmailAsync(string email);
}
