namespace LegalDocSystem.API.Middleware;

/// <summary>
/// Adds security-hardening HTTP response headers.
///
/// CSRF posture: API calls are authenticated by JWT Bearer tokens sent via the Authorization header.
/// Browsers do not automatically attach Bearer tokens to cross-site requests (unlike cookies),
/// so a forged cross-origin request cannot be authenticated unless the attacker can access
/// and explicitly send the victim's token.
/// The one cookie is the refresh token, read only by /api/auth/refresh and /api/auth/logout. It is
/// Partitioned, so browsers don't send it from another site's pages; without partitioning support a
/// forged call could at most rotate it or sign the user out, as CORS hides the response.
/// Don't authenticate any other endpoint with a cookie without adding AntiForgery services.
/// </summary>
public class SecurityHeadersMiddleware
{
    private readonly RequestDelegate _next;

    public SecurityHeadersMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        context.Response.Headers["X-Frame-Options"] = "DENY";
        context.Response.Headers["X-XSS-Protection"] = "1; mode=block";
        context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
        context.Response.Headers["Permissions-Policy"] =
            "camera=(), microphone=(), geolocation=(), payment=()";
        context.Response.Headers["Content-Security-Policy"] =
            "default-src 'self'; " +
            "script-src 'self' 'unsafe-inline'; " +
            "style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; " +
            "connect-src 'self'; " +
            "font-src 'self'; " +
            "frame-ancestors 'none';";
        // Prevent MIME-type sniffing on downloads
        context.Response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";

        await _next(context);
    }
}
