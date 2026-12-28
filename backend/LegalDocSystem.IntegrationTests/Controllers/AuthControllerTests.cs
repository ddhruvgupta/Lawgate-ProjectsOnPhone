using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using FluentAssertions;
using LegalDocSystem.Application.DTOs.Auth;
using LegalDocSystem.Application.Interfaces;
using LegalDocSystem.Domain.Entities;
using LegalDocSystem.Infrastructure.Data;
using LegalDocSystem.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace LegalDocSystem.IntegrationTests.Controllers;

[Collection("Integration")]
public class AuthControllerTests : IAsyncLifetime
{
    private readonly TestWebAppFactory _factory;
    private HttpClient _client = null!;

    public AuthControllerTests(TestWebAppFactory factory)
    {
        _factory = factory;
    }

    public async Task InitializeAsync()
    {
        await _factory.InitializeDatabaseAsync();
        _client = _factory.CreateClient();
    }

    public Task DisposeAsync()
    {
        _client.Dispose();
        return Task.CompletedTask;
    }

    // Replicates AuthService.HashToken for setting up test DB state
    private static string HashToken(string token)
    {
        var bytes = SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token));
        return Convert.ToBase64String(bytes);
    }

    private async Task<User> GetUserFromDbAsync(string email)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await db.Users.FirstAsync(u => u.Email == email);
    }

    private async Task UpdateUserAsync(string email, Action<User> update)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = await db.Users.FirstAsync(u => u.Email == email);
        update(user);
        await db.SaveChangesAsync();
    }

    // ─── Register ──────────────────────────────────────────────────────────

    private static object ValidRegisterPayload(string email = "newowner@integration.com", string companyEmail = "newco@integration.com") => new
    {
        companyName = "Integration Law Firm",
        companyEmail,
        firstName = "Jane",
        lastName = "Smith",
        email,
        password = "Secure@1234",
    };

    [Fact]
    public async Task Register_WithValidData_Returns200WithToken()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload());

        response.StatusCode.Should().Be(HttpStatusCode.OK);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("success").GetBoolean().Should().BeTrue();
        doc.RootElement.GetProperty("data").GetProperty("token").GetString()
            .Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Register_WithValidData_PersistsUserToDatabase()
    {
        await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload());

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == "newowner@integration.com");
        user.Should().NotBeNull();
        user!.FirstName.Should().Be("Jane");
        user.LastName.Should().Be("Smith");
    }

    [Fact]
    public async Task Register_WithValidData_SetsIsEmailVerifiedFalse()
    {
        await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload());

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = await db.Users.FirstAsync(u => u.Email == "newowner@integration.com");
        user.IsEmailVerified.Should().BeFalse();
        user.EmailVerificationToken.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Register_WithValidData_CreatesTrialCompany()
    {
        await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload());

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var company = await db.Companies.FirstOrDefaultAsync(c => c.Email == "newco@integration.com");
        company.Should().NotBeNull();
        company!.Name.Should().Be("Integration Law Firm");
        company.IsActive.Should().BeTrue();
    }

    [Fact]
    public async Task Register_WithPhone_Returns200()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Phone Firm",
            companyEmail = "phonefirm@integration.com",
            firstName = "John",
            lastName = "Doe",
            email = "john.phone@integration.com",
            password = "Secure@1234",
            phone = "+14047175785",
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Register_WithoutPhone_Returns200()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "No Phone Firm",
            companyEmail = "nophone@integration.com",
            firstName = "John",
            lastName = "Doe",
            email = "nophone@integration.com",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Register_WithMissingCompanyName_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyEmail = "x@test.com",
            firstName = "A",
            lastName = "B",
            email = "x@test.com",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithMissingFirstName_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Firm",
            companyEmail = "x@test.com",
            lastName = "B",
            email = "x@test.com",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithMissingLastName_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Firm",
            companyEmail = "x@test.com",
            firstName = "A",
            email = "x@test.com",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithMissingEmail_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Firm",
            companyEmail = "x@test.com",
            firstName = "A",
            lastName = "B",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithInvalidEmailFormat_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Firm",
            companyEmail = "not-an-email",
            firstName = "A",
            lastName = "B",
            email = "also-not-email",
            password = "Secure@1234",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithPasswordTooShort_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/auth/register", new
        {
            companyName = "Firm",
            companyEmail = "x@test.com",
            firstName = "A",
            lastName = "B",
            email = "x@test.com",
            password = "short",
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WithDuplicateUserEmail_Returns400()
    {
        // Arrange — register once
        await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload(
            email: "dup@integration.com", companyEmail: "dup1@integration.com"));

        // Act — second registration with same user email
        var response = await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload(
            email: "dup@integration.com", companyEmail: "dup2@integration.com"));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("success").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Register_WithDuplicateCompanyEmail_Returns400()
    {
        // Arrange — register once
        await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload(
            email: "owner1@integration.com", companyEmail: "shared@integration.com"));

        // Act — second registration with same company email
        var response = await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload(
            email: "owner2@integration.com", companyEmail: "shared@integration.com"));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("success").GetBoolean().Should().BeFalse();
    }

    // ─── Login ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Login_WithValidCredentials_Returns200WithToken()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/login", new
        {
            email = "owner@test.com",
            password = "Test@1234"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var success = doc.RootElement.GetProperty("success").GetBoolean();
        success.Should().BeTrue();

        var token = doc.RootElement.GetProperty("data").GetProperty("token").GetString();
        token.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Login_WithWrongPassword_Returns401()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/login", new
        {
            email = "owner@test.com",
            password = "WrongPassword"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Login_WithUnknownEmail_Returns401()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/login", new
        {
            email = "nobody@unknown.com",
            password = "Test@1234"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    // ─── RefreshToken ──────────────────────────────────────────────────────

    // Cookies are handled by hand: the test client talks http, so it would never send a Secure cookie.
    private HttpClient CreateCookielessClient() =>
        _factory.CreateClient(new() { HandleCookies = false });

    private static async Task<HttpResponseMessage> PostWithCookieAsync(HttpClient client, string url, string cookie)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, url);
        request.Headers.Add("Cookie", cookie);
        request.Headers.Add("X-Requested-With", "XMLHttpRequest");
        return await client.SendAsync(request);
    }

    private static string RefreshSetCookie(HttpResponseMessage response) =>
        response.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("refresh_token="));

    private static async Task<HttpResponseMessage> LoginAsOwnerAsync(HttpClient client)
    {
        var response = await client.PostAsJsonAsync("/api/auth/login", new { email = "owner@test.com", password = "Test@1234" });
        response.EnsureSuccessStatusCode();
        return response;
    }

    [Fact]
    public async Task Login_SendsRefreshTokenOnlyAsHttpOnlyCookie()
    {
        var response = await LoginAsOwnerAsync(CreateCookielessClient());

        RefreshSetCookie(response).ToLowerInvariant().Should()
            .Contain("httponly").And.Contain("secure").And.Contain("samesite=none")
            .And.Contain("partitioned").And.Contain("path=/api/auth");
        (await response.Content.ReadAsStringAsync()).Should().NotContainEquivalentOf("refreshToken");
    }

    [Fact]
    public async Task RefreshToken_WithCookie_Returns200WithNewTokenAndCookie()
    {
        var client = CreateCookielessClient();
        var cookie = RefreshSetCookie(await LoginAsOwnerAsync(client)).Split(';')[0];

        var response = await PostWithCookieAsync(client, "/api/auth/refresh", cookie);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        doc.RootElement.GetProperty("data").GetProperty("token").GetString().Should().NotBeNullOrWhiteSpace();
        RefreshSetCookie(response).Split(';')[0].Should().NotBe(cookie);
    }

    [Theory]
    [InlineData("refresh_token=completely-invalid-token")]
    [InlineData("unrelated=1")]
    public async Task RefreshToken_WithoutValidCookie_Returns401(string cookie)
    {
        var response = await PostWithCookieAsync(CreateCookielessClient(), "/api/auth/refresh", cookie);

        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Logout_EndsSessionAndExpiresCookie()
    {
        var client = CreateCookielessClient();
        var cookie = RefreshSetCookie(await LoginAsOwnerAsync(client)).Split(';')[0];

        var logout = await PostWithCookieAsync(client, "/api/auth/logout", cookie);
        var refresh = await PostWithCookieAsync(client, "/api/auth/refresh", cookie);

        logout.StatusCode.Should().Be(HttpStatusCode.OK);
        RefreshSetCookie(logout).Should().StartWith("refresh_token=;").And.Contain("1970");
        refresh.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Logout_RevokesEveryTokenOfTheSession_ButNotOtherDevices()
    {
        var client = CreateCookielessClient();
        var otherDevice = RefreshSetCookie(await LoginAsOwnerAsync(client)).Split(';')[0];
        var first = RefreshSetCookie(await LoginAsOwnerAsync(client)).Split(';')[0];
        // Two tabs refreshing together each get their own token.
        var second = RefreshSetCookie(await PostWithCookieAsync(client, "/api/auth/refresh", first)).Split(';')[0];
        var third = RefreshSetCookie(await PostWithCookieAsync(client, "/api/auth/refresh", first)).Split(';')[0];

        await PostWithCookieAsync(client, "/api/auth/logout", second);

        foreach (var cookie in new[] { first, second, third })
            (await PostWithCookieAsync(client, "/api/auth/refresh", cookie)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await PostWithCookieAsync(client, "/api/auth/refresh", otherDevice)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("/api/auth/refresh")]
    [InlineData("/api/auth/logout")]
    public async Task CookieEndpoint_WithoutCsrfHeader_Returns400AndKeepsSession(string url)
    {
        var client = CreateCookielessClient();
        var cookie = RefreshSetCookie(await LoginAsOwnerAsync(client)).Split(';')[0];
        var forged = new HttpRequestMessage(HttpMethod.Post, url);
        forged.Headers.Add("Cookie", cookie);

        var response = await client.SendAsync(forged);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        response.Headers.Contains("Set-Cookie").Should().BeFalse();
        (await PostWithCookieAsync(client, "/api/auth/refresh", cookie)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    // ─── ForgotPassword ────────────────────────────────────────────────────

    [Fact]
    public async Task ForgotPassword_WithValidEmail_Returns200()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/forgot-password", new
        {
            email = "owner@test.com"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetProperty("success").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task ForgotPassword_WithUnknownEmail_StillReturns200()
    {
        // The endpoint silently ignores unknown emails to prevent email enumeration
        var response = await _client.PostAsJsonAsync("/api/auth/forgot-password", new
        {
            email = "nobody@unknown.com"
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ForgotPassword_WithInvalidEmailFormat_Returns400()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/forgot-password", new
        {
            email = "not-an-email"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ─── ResetPassword ─────────────────────────────────────────────────────

    [Fact]
    public async Task ResetPassword_WithValidToken_Returns200()
    {
        // Arrange: inject a known reset token directly into DB
        const string rawToken = "integration-test-reset-token";
        await UpdateUserAsync("owner@test.com", u =>
        {
            u.ResetToken = HashToken(rawToken);
            u.ResetTokenExpiry = DateTime.UtcNow.AddHours(1);
        });

        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/reset-password", new
        {
            token = rawToken,
            newPassword = "NewIntegration@1234",
            confirmPassword = "NewIntegration@1234"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.OK);

        // Restore password so other tests still work
        await UpdateUserAsync("owner@test.com", u =>
        {
            u.PasswordHash = BCrypt.Net.BCrypt.HashPassword("Test@1234");
        });
    }

    [Fact]
    public async Task ResetPassword_WithInvalidToken_Returns400()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/reset-password", new
        {
            token = "invalid-token",
            newPassword = "NewPassword@1234",
            confirmPassword = "NewPassword@1234"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task ResetPassword_WithMismatchedPasswords_Returns400()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/reset-password", new
        {
            token = "some-token",
            newPassword = "Password@1234",
            confirmPassword = "DifferentPassword@1234"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ─── VerifyEmail ───────────────────────────────────────────────────────

    [Fact]
    public async Task VerifyEmail_WithValidToken_Returns200WithVerifiedUserId()
    {
        // Arrange: inject a known verification token
        const string rawToken = "integration-test-verify-token";
        await UpdateUserAsync("owner@test.com", u =>
        {
            u.IsEmailVerified = false;
            u.EmailVerificationToken = HashToken(rawToken);
            u.EmailVerificationTokenExpiry = DateTime.UtcNow.AddHours(24);
        });

        try
        {
            // Act
            var response = await _client.PostAsJsonAsync("/api/auth/verify-email", new
            {
                token = rawToken
            });

            // Assert: the response names the account that was verified
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            var owner = await GetUserFromDbAsync("owner@test.com");
            owner.IsEmailVerified.Should().BeTrue();
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            doc.RootElement.GetProperty("success").GetBoolean().Should().BeTrue();
            doc.RootElement.GetProperty("data").GetProperty("userId").GetInt32().Should().Be(owner.Id);
        }
        finally
        {
            // Shared owner: leave it verified even if the call failed (see ResendVerification test).
            await UpdateUserAsync("owner@test.com", u => u.IsEmailVerified = true);
        }
    }

    [Fact]
    public async Task VerifyEmail_WithInvalidToken_Returns400()
    {
        // Act
        var response = await _client.PostAsJsonAsync("/api/auth/verify-email", new
        {
            token = "invalid-verify-token"
        });

        // Assert
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ─── ResendVerification ────────────────────────────────────────────────

    [Fact]
    public async Task ResendVerification_WithValidEmail_Returns200()
    {
        // Ensure user is not yet verified
        await UpdateUserAsync("owner@test.com", u => u.IsEmailVerified = false);
        try
        {
            // Act
            var response = await _client.PostAsJsonAsync("/api/auth/resend-verification", new
            {
                email = "owner@test.com"
            });

            // Assert
            response.StatusCode.Should().Be(HttpStatusCode.OK);
        }
        finally
        {
            // The owner is shared by every test in the collection, and unverified users
            // can't log in: put it back, or later tests that log in as the owner get 401.
            await UpdateUserAsync("owner@test.com", u => u.IsEmailVerified = true);
        }
    }

    [Fact]
    public async Task ResendVerification_WithUnknownEmail_StillReturns200()
    {
        // Silently ignores unknown emails to prevent email enumeration
        var response = await _client.PostAsJsonAsync("/api/auth/resend-verification", new
        {
            email = "nobody@unknown.com"
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Emails_IgnoreCaseAndOuterSpaces()
    {
        (await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload("Mixed.Case@Integration.com", "Mixed.Co@Integration.com")))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        await UpdateUserAsync("mixed.case@integration.com", u => u.IsEmailVerified = true);

        await _factory.GetAuthTokenAsync(_client, " MIXED.case@integration.com ", "Secure@1234");

        (await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload("MIXED.CASE@integration.com", "other.co@integration.com")))
            .StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload("other@integration.com", "MIXED.CO@integration.com")))
            .StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Register_WhenItFails_LeavesNoCompanyBehind()
    {
        var tooLong = new RegisterDto
        {
            CompanyName = "Retry Firm",
            CompanyEmail = "retry.co@integration.com",
            FirstName = new string('a', 101),
            LastName = "Smith",
            Email = "retry@integration.com",
            Password = "Secure@1234",
        };
        (await _client.PostAsJsonAsync("/api/auth/register", tooLong)).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // Call the service directly too, past the length check, so the save itself fails.
        using var scope = _factory.Services.CreateScope();
        var register = () => scope.ServiceProvider.GetRequiredService<IAuthService>().RegisterAsync(tooLong);
        await register.Should().ThrowAsync<DbUpdateException>();

        (await _client.PostAsJsonAsync("/api/auth/register", ValidRegisterPayload("retry@integration.com", "retry.co@integration.com")))
            .StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
